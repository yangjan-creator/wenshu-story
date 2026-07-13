import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createProject } from '@/lib/repos/projects';
import { createCard, updateCard } from '@/lib/repos/cards';
import { addFact } from '@/lib/repos/facts';
import { createChapter, patchChapter, getChapter } from '@/lib/repos/chapters';
import { createProposal, getProposal, listProposals } from '@/lib/repos/proposals';
import { runConsistencyCheck, hasHardViolation } from '@/lib/consistency-check';
import { draftBeat } from '@/lib/modes/draft-beat';
import type { GenFn, GenJsonFn } from '@/lib/gemini';

// SPEC_原子事實治理 §5 一致性審查站：「檢驗和比對」——比對提案正文與該章約束包 facts，
// violation（硬約束矛盾）擋 accept 需 force、evolution 自動開 fact-update 提案、
// inferred（軟約束）矛盾降級為 notice 不擋。

const H = { 'content-type': 'application/json', authorization: 'Bearer dev-token' };
const fakeGen: GenFn = async () => ({ text: '固定生成正文，供審查測試用。' });

let pid: string;
beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: '一致性審查測試書' })).id;
});

async function setupChapterWithFact(x: { evidence?: any; factText?: string }) {
  const card = await createCard({ projectId: pid, type: 'character', title: '澈' });
  await addFact({ cardId: card.id, text: x.factText ?? '皇宮內人見人愛的最小的皇子', evidence: x.evidence });
  await updateCard(card.id, { status: 'canon' });
  const ch = await createChapter({ projectId: pid, title: '審查測試章' + Math.random() });
  await patchChapter(ch.id, 1, { outlineMd: '大綱', beats: [{ no: 1, summary: '拍', card_refs: [card.id] }] });
  return (await getChapter(ch.id))!;
}

describe('runConsistencyCheck：verdict 分類與落庫', () => {
  it('violation（decree 硬約束）→ findings 存 violation，proposals.checks 落庫', async () => {
    const ch = await setupChapterWithFact({});
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: 'x' } });
    const fakeCheckGen: GenJsonFn = async ({ user }) => {
      const m = /factId=(\S+)/.exec(user);
      return { findings: [{ factId: m![1], verdict: 'violation', quote: '不受寵的九皇子各家婉拒', reason: '與人見人愛矛盾' }] };
    };
    const checks = await runConsistencyCheck({ chapter: ch, proposalId: p.id, text: '不受寵的九皇子各家婉拒', gen: fakeCheckGen });
    expect('findings' in checks).toBe(true);
    expect((checks as any).findings[0].verdict).toBe('violation');
    expect((checks as any).findings[0].quote).toBe('不受寵的九皇子各家婉拒');

    const stored = await getProposal(p.id);
    expect(stored!.checks.findings[0].verdict).toBe('violation');
    expect(hasHardViolation(stored!.checks)).toBe(true);
  });

  it('evolution → 自動開 fact-update 提案，連結進 checks.factUpdateProposalIds', async () => {
    const ch = await setupChapterWithFact({});
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: 'x' } });
    const fakeCheckGen: GenJsonFn = async ({ user }) => {
      const m = /factId=(\S+)/.exec(user);
      return { findings: [{ factId: m![1], verdict: 'evolution', quote: '澈終於被冊立為太子', reason: '劇情演進', newText: '澈已被冊立為太子' }] };
    };
    const checks = await runConsistencyCheck({ chapter: ch, proposalId: p.id, text: '澈終於被冊立為太子', gen: fakeCheckGen }) as any;
    expect(checks.findings[0].verdict).toBe('evolution');
    expect(checks.factUpdateProposalIds.length).toBe(1);

    const fu = await getProposal(checks.factUpdateProposalIds[0]);
    expect(fu!.kind).toBe('fact-update');
    expect(fu!.status).toBe('pending');
    expect(fu!.payload.newText).toBe('澈已被冊立為太子');
    expect(fu!.payload.origin).toBe('consistency-check');
    expect(fu!.payload.evidence.kind).toBe('anchored');
    expect(fu!.payload.evidence.chapterId).toBe(ch.id);

    // 原正文提案不受影響、仍 pending（§5：evolution 不擋原提案）
    expect((await getProposal(p.id))!.status).toBe('pending');
  });

  it('inferred（軟約束）矛盾降級為 notice，不算硬 violation', async () => {
    const ch = await setupChapterWithFact({ evidence: { kind: 'inferred' } });
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: 'x' } });
    const fakeCheckGen: GenJsonFn = async ({ user }) => {
      const m = /factId=(\S+)/.exec(user);
      return { findings: [{ factId: m![1], verdict: 'violation', quote: '矛盾句', reason: '推導矛盾' }] };
    };
    const checks = await runConsistencyCheck({ chapter: ch, proposalId: p.id, text: '矛盾句', gen: fakeCheckGen }) as any;
    expect(checks.findings[0].verdict).toBe('notice'); // 降級，不是 violation
    expect(hasHardViolation(checks)).toBe(false);
  });

  it('ok → 綠燈，findings 可為空／全 ok', async () => {
    const ch = await setupChapterWithFact({});
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: 'x' } });
    const fakeCheckGen: GenJsonFn = async () => ({ findings: [] });
    const checks = await runConsistencyCheck({ chapter: ch, proposalId: p.id, text: '無關正文', gen: fakeCheckGen }) as any;
    expect(checks.findings).toEqual([]);
    expect(hasHardViolation(checks)).toBe(false);
  });

  it('本章無可比對事實（facts 為空）→ 不呼叫模型，findings 空陣列', async () => {
    const ch = await createChapter({ projectId: pid, title: '無設定卡章' });
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: 'x' } });
    let called = false;
    const fakeCheckGen: GenJsonFn = async () => { called = true; return { findings: [] }; };
    const checks = await runConsistencyCheck({ chapter: ch, proposalId: p.id, text: '正文', gen: fakeCheckGen }) as any;
    expect(called).toBe(false);
    expect(checks.findings).toEqual([]);
  });

  it('checker 呼叫失敗 → 存 {error}，不擋提案（proposal 仍 pending 可查）', async () => {
    const ch = await setupChapterWithFact({});
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: 'x' } });
    const throwingGen: GenJsonFn = async () => { throw new Error('模型掛了'); };
    const checks = await runConsistencyCheck({ chapter: ch, proposalId: p.id, text: '正文', gen: throwingGen }) as any;
    expect(checks.error).toContain('模型掛了');
    expect((await getProposal(p.id))!.status).toBe('pending');
  });

  it('gated 事實不進審查比對範圍（隱線不外洩，連 checker 輸入都不給）', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '赤瑤' });
    const ch1 = await createChapter({ projectId: pid, title: '審查章一' });
    const { insertChapterAfter } = await import('@/lib/repos/chapters');
    const chLater = await insertChapterAfter(ch1.id, '審查揭曉章');
    await addFact({ cardId: card.id, text: '鳳凰之後的祕密血脈', revealAtChapterId: chLater!.id });
    await updateCard(card.id, { status: 'canon' });
    await patchChapter(ch1.id, 1, { beats: [{ no: 1, summary: '拍', card_refs: [card.id] }] });
    const ch = (await getChapter(ch1.id))!;

    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: 'x' } });
    let seenUser = '';
    const fakeCheckGen: GenJsonFn = async ({ user }) => { seenUser = user; return { findings: [] }; };
    await runConsistencyCheck({ chapter: ch, proposalId: p.id, text: '正文', gen: fakeCheckGen });
    expect(seenUser).not.toContain('鳳凰之後');
  });
});

describe('draftBeat：draft-beat 提案建立後自動跑審查（S3 觸發點）', () => {
  it('proposal.checks 已附上（同一次呼叫內完成，不用另外查）', async () => {
    const ch = await setupChapterWithFact({});
    const confirmed = (await getChapter(ch.id))!;
    await patchChapter(ch.id, confirmed.version, { flags: { outline_confirmed: true } });
    const chNow = (await getChapter(ch.id))!;
    const fakeCheckGen: GenJsonFn = async ({ user }) => {
      const m = /factId=(\S+)/.exec(user);
      return { findings: [{ factId: m![1], verdict: 'ok', quote: '', reason: '相符' }] };
    };
    const r = await draftBeat({ chapter: chNow, beatNo: 1, gen: fakeGen, checkGen: fakeCheckGen });
    expect(r.ok).toBe(true);
    expect((r as any).proposal.checks.findings[0].verdict).toBe('ok');
  });
});

describe('POST /api/proposals/:id/accept：硬約束矛盾擋接受，需 force=1', () => {
  it('有 violation 未帶 force → 409 CHECK_VIOLATION，正文不變', async () => {
    const ch = await setupChapterWithFact({});
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: '不受寵的段落' } });
    const fakeCheckGen: GenJsonFn = async ({ user }) => {
      const m = /factId=(\S+)/.exec(user);
      return { findings: [{ factId: m![1], verdict: 'violation', quote: '不受寵', reason: '矛盾' }] };
    };
    await runConsistencyCheck({ chapter: ch, proposalId: p.id, text: '不受寵的段落', gen: fakeCheckGen });

    const { POST } = await import('@/app/api/proposals/[id]/accept/route');
    const res = await POST(new Request('http://x/a', { method: 'POST', headers: H }), { params: Promise.resolve({ id: p.id }) });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe('CHECK_VIOLATION');
    expect((await getChapter(ch.id))!.body_md).not.toContain('不受寵');
  });

  it('force=1 → 放行，checks 記錄 overriddenBy:user，正文真的被套用', async () => {
    const ch = await setupChapterWithFact({});
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: '強制通過的段落' } });
    const fakeCheckGen: GenJsonFn = async ({ user }) => {
      const m = /factId=(\S+)/.exec(user);
      return { findings: [{ factId: m![1], verdict: 'violation', quote: 'x', reason: 'y' }] };
    };
    await runConsistencyCheck({ chapter: ch, proposalId: p.id, text: '強制通過的段落', gen: fakeCheckGen });

    const { POST } = await import('@/app/api/proposals/[id]/accept/route');
    const res = await POST(new Request('http://x/a?force=1', { method: 'POST', headers: H }), { params: Promise.resolve({ id: p.id }) });
    expect(res.status).toBe(200);
    expect((await getChapter(ch.id))!.body_md).toContain('強制通過的段落');
    expect((await getProposal(p.id))!.checks.overriddenBy).toBe('user');
  });

  it('沒有 violation（ok/未審）→ 正常直接放行，不需 force', async () => {
    const ch = await setupChapterWithFact({});
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: '正常段落' } });
    const { POST } = await import('@/app/api/proposals/[id]/accept/route');
    const res = await POST(new Request('http://x/a', { method: 'POST', headers: H }), { params: Promise.resolve({ id: p.id }) });
    expect(res.status).toBe(200);
    expect((await getChapter(ch.id))!.body_md).toContain('正常段落');
  });
});

describe('外部提案門 POST /api/projects/:id/proposals 也跑審查（S3 第二觸發點）', () => {
  it('提交後回傳的 proposal 附 checks（未設 API key 環境下至少落 {error} 或 {findings}）', async () => {
    const ch = await setupChapterWithFact({});
    const { POST } = await import('@/app/api/projects/[id]/proposals/route');
    const res = await POST(
      new Request('http://x', { method: 'POST', headers: H, body: JSON.stringify({ kind: 'text-append', targetId: ch.id, payload: { text: '外部生成正文' } }) }),
      { params: Promise.resolve({ id: pid }) },
    );
    expect(res.status).toBe(201);
    const body = (await res.json()).data;
    expect(body.checks).toBeTruthy();
    expect('findings' in body.checks || 'error' in body.checks).toBe(true);
    const stored = await getProposal(body.id);
    expect(stored!.checks).toBeTruthy();
  });
});

// 2026-07-12 prod 事故回歸：拍沒掛 card_refs（人工/匯入常態）→ 原版 0 事實可比 → 違規句空手放行。
// 修法＝取卡加名字/別名比對（含提案正文本身）。此測試鎖住該路徑。
describe('取卡名字比對（refs 沒掛也吃得到事實）', () => {
  it('拍無 card_refs、提案正文出現卡別名 → 仍選到事實並抓出 violation', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '玄澈', aliases: ['九皇子'] });
    await addFact({ cardId: card.id, text: '皇宮內人見人愛的最小的皇子' });
    await updateCard(card.id, { status: 'canon' });
    const ch0 = await createChapter({ projectId: pid, title: '無refs章' });
    await patchChapter(ch0.id, 1, { beats: [{ no: 1, summary: '宮牆日常' }] }); // 故意不掛 card_refs
    const ch = (await getChapter(ch0.id))!;
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: 'x' } });
    let sawFact = false;
    const fakeCheckGen: GenJsonFn = async ({ user }) => {
      sawFact = user.includes('人見人愛');
      const m = /factId=(\S+)/.exec(user);
      return { findings: [{ factId: m![1], verdict: 'violation', quote: '不受寵的九皇子', reason: '矛盾' }] };
    };
    const checks = await runConsistencyCheck({ chapter: ch, proposalId: p.id, text: '不受寵的九皇子人人避之', gen: fakeCheckGen }) as any;
    expect(sawFact).toBe(true); // 事實真的進了比對 prompt
    expect(checks.factsCount).toBeGreaterThan(0);
    expect(checks.findings[0].verdict).toBe('violation');
  });

  it('正文完全無任何卡名 → factsCount=0 記錄為未比對，不炸', async () => {
    const ch0 = await createChapter({ projectId: pid, title: 'すqq無關章' });
    const ch = (await getChapter(ch0.id))!;
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: 'x' } });
    const checks = await runConsistencyCheck({ chapter: ch, proposalId: p.id, text: '毫無關聯的句子。', gen: async () => ({ findings: [] }) }) as any;
    expect(checks.factsCount).toBe(0);
    expect(checks.findings).toEqual([]);
  });
});

// 2026-07-13 判準閘門回歸：evolution 無正文引句＝不採信（首日 20 張垃圾改卡提案事故）
describe('evolution 無 quote 閘門', () => {
  it('checker 回 evolution 但 quote 空 → 不進 findings、不開 fact-update 提案', async () => {
    const ch = await setupChapterWithFact({});
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: 'x' } });
    const fakeCheckGen: GenJsonFn = async ({ user }) => {
      const m = /factId=(\S+)/.exec(user);
      return { findings: [{ factId: m![1], verdict: 'evolution', quote: '', reason: '相符，但正文補充了細節', newText: '換句話說的同一件事' }] };
    };
    const checks = await runConsistencyCheck({ chapter: ch, proposalId: p.id, text: '與事實相符的正文。', gen: fakeCheckGen }) as any;
    expect(checks.findings).toEqual([]);
    expect(checks.factUpdateProposalIds).toEqual([]);
  });
});

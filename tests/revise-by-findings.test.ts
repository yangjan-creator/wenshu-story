import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createProject } from '@/lib/repos/projects';
import { createCard, updateCard } from '@/lib/repos/cards';
import { addFact } from '@/lib/repos/facts';
import { createChapter, patchChapter, getChapter } from '@/lib/repos/chapters';
import { createProposal, getProposal, rejectProposal } from '@/lib/repos/proposals';
import { runConsistencyCheck } from '@/lib/consistency-check';
import { reviseByFindings } from '@/lib/modes/revise-by-findings';
import type { GenFn, GenJsonFn } from '@/lib/gemini';

// 提案卡「⟳ 照矛盾修正重寫」：矛盾清單回爐重寫該拍，成功即產生替代提案、舊提案自動退場。

const H = { 'content-type': 'application/json', authorization: 'Bearer dev-token' };

let pid: string;
beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: '照矛盾重寫測試書' })).id;
});

async function setupChapterWithBeat() {
  const card = await createCard({ projectId: pid, type: 'character', title: '澈' });
  await addFact({ cardId: card.id, text: '皇宮內人見人愛的最小的皇子' });
  await updateCard(card.id, { status: 'canon' });
  const ch0 = await createChapter({ projectId: pid, title: '重寫測試章' + Math.random() });
  await patchChapter(ch0.id, 1, { outlineMd: '大綱', beats: [{ no: 1, summary: '拍', card_refs: [card.id] }] });
  return (await getChapter(ch0.id))!;
}

describe('reviseByFindings（lib）：照矛盾修正重寫', () => {
  it('有硬約束矛盾的 pending 提案 → 新提案取代舊提案，矛盾清單真的進了 prompt', async () => {
    const ch = await setupChapterWithBeat();
    const old = await createProposal({
      projectId: pid, kind: 'text-append', targetId: ch.id,
      payload: { text: '不受寵的九皇子人人避之', beat_no: 1 },
    });
    const fakeCheckGenViolation: GenJsonFn = async ({ user }) => {
      const m = /factId=(\S+)/.exec(user);
      return { findings: [{ factId: m![1], verdict: 'violation', quote: '不受寵的九皇子人人避之', reason: '與人見人愛矛盾' }] };
    };
    await runConsistencyCheck({ chapter: ch, proposalId: old.id, text: '不受寵的九皇子人人避之', gen: fakeCheckGenViolation });
    const oldWithChecks = (await getProposal(old.id))!;

    let capturedUser = '';
    const fakeGen: GenFn = async ({ user }) => { capturedUser = user; return { text: '重寫後正文，符合人見人愛設定。' }; };
    const fakeCheckGenOk: GenJsonFn = async () => ({ findings: [] });

    const r = await reviseByFindings({ proposal: oldWithChecks, chapter: ch, gen: fakeGen, checkGen: fakeCheckGenOk });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error('unreachable');
    expect(r.proposal.status).toBe('pending');
    expect(r.proposal.payload.beat_no).toBe(1);
    expect(r.proposal.kind).toBe('text-append');
    expect(r.replacedProposalId).toBe(old.id);

    expect(capturedUser).toContain('不受寵的九皇子人人避之'); // quote
    expect(capturedUser).toContain('與人見人愛矛盾'); // reason
    expect((await getProposal(old.id))!.status).toBe('rejected'); // 舊提案已退場
  });
});

describe('POST /api/proposals/:id/revise-by-findings', () => {
  it('沒有硬約束矛盾 → 422 no_violations', async () => {
    const ch = await setupChapterWithBeat();
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: 'x', beat_no: 1 } });
    await runConsistencyCheck({ chapter: ch, proposalId: p.id, text: 'x', gen: async () => ({ findings: [] }) });

    const { POST } = await import('@/app/api/proposals/[id]/revise-by-findings/route');
    const res = await POST(new Request('http://x', { method: 'POST', headers: H }), { params: Promise.resolve({ id: p.id }) });
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.reason).toBe('no_violations');
  });

  it('提案已非 pending → 422 not_pending', async () => {
    const ch = await setupChapterWithBeat();
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: 'x', beat_no: 1 } });
    const fakeCheckGenViolation: GenJsonFn = async ({ user }) => {
      const m = /factId=(\S+)/.exec(user);
      return { findings: [{ factId: m![1], verdict: 'violation', quote: 'x', reason: 'y' }] };
    };
    await runConsistencyCheck({ chapter: ch, proposalId: p.id, text: 'x', gen: fakeCheckGenViolation });
    await rejectProposal(p.id);

    const { POST } = await import('@/app/api/proposals/[id]/revise-by-findings/route');
    const res = await POST(new Request('http://x', { method: 'POST', headers: H }), { params: Promise.resolve({ id: p.id }) });
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.reason).toBe('not_pending');
  });
});

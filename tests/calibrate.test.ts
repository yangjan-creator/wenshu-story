import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createProject } from '@/lib/repos/projects';
import { createCard, updateCard, getCardWithFacts } from '@/lib/repos/cards';
import { addFact } from '@/lib/repos/facts';
import { createChapter, patchChapter } from '@/lib/repos/chapters';
import { getProposal } from '@/lib/repos/proposals';
import { runCalibrate } from '@/lib/calibrate';
import type { GenJsonFn } from '@/lib/gemini';

// SPEC_原子事實治理 §9 卡片校準：RAG 撈提及該卡的正文 → 模型逐條核對事實 →
// violation/stale 自動開 fact-update 提案；ok/unanchored 不開提案；跑一次一卡。

let pid: string;
beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: '校準測試書' })).id;
});

describe('runCalibrate', () => {
  it('violation → report 附 verdict，自動開 fact-update 提案', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '澈校準測試' });
    const fact = await addFact({ cardId: card.id, text: '皇宮內人見人愛的最小的皇子' });
    await updateCard(card.id, { status: 'canon' });
    const ch = await createChapter({ projectId: pid, title: '校準章一' });
    await patchChapter(ch.id, 1, { bodyMd: '澈校準測試站在殿前，人人避之唯恐不及，沒有人喜歡他。' });

    const fakeGen: GenJsonFn = async ({ user }) => {
      expect(user).toContain('澈校準測試站在殿前');
      return { report: [{ factId: fact.id, verdict: 'violation', quote: '沒有人喜歡他', chapterId: ch.id, newText: '皇宮內不受寵的皇子', reason: '正文與事實矛盾' }] };
    };
    const r = await runCalibrate({ cardId: card.id, gen: fakeGen });
    expect('report' in r).toBe(true);
    const rr = r as any;
    expect(rr.report[0].verdict).toBe('violation');
    expect(rr.factUpdateProposalIds.length).toBe(1);

    const fu = await getProposal(rr.factUpdateProposalIds[0]);
    expect(fu!.kind).toBe('fact-update');
    expect(fu!.payload.origin).toBe('calibrate');
    expect(fu!.payload.factId).toBe(fact.id);
    expect(fu!.payload.newText).toBe('皇宮內不受寵的皇子');
    expect(fu!.payload.evidence.chapterId).toBe(ch.id);
  });

  it('stale → 同樣自動開 fact-update 提案', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '陳舊校準測試' });
    const fact = await addFact({ cardId: card.id, text: '舊版本描述' });
    await updateCard(card.id, { status: 'canon' });
    const ch = await createChapter({ projectId: pid, title: '校準章二' });
    await patchChapter(ch.id, 1, { bodyMd: '陳舊校準測試如今已是全新的樣子了。' });

    const fakeGen: GenJsonFn = async () => ({
      report: [{ factId: fact.id, verdict: 'stale', quote: '全新的樣子', chapterId: ch.id, newText: '全新描述', reason: '過時' }],
    });
    const r = (await runCalibrate({ cardId: card.id, gen: fakeGen })) as any;
    expect(r.report[0].verdict).toBe('stale');
    expect(r.factUpdateProposalIds.length).toBe(1);
  });

  it('ok / unanchored → 不開任何提案', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '相符校準測試' });
    const fact1 = await addFact({ cardId: card.id, text: '事實一' });
    const fact2 = await addFact({ cardId: card.id, text: '事實二' });
    await updateCard(card.id, { status: 'canon' });
    const ch = await createChapter({ projectId: pid, title: '校準章三' });
    await patchChapter(ch.id, 1, { bodyMd: '相符校準測試出場，一切如常。' });

    const fakeGen: GenJsonFn = async () => ({
      report: [
        { factId: fact1.id, verdict: 'ok', reason: '相符' },
        { factId: fact2.id, verdict: 'unanchored', reason: '正文沒寫到' },
      ],
    });
    const r = (await runCalibrate({ cardId: card.id, gen: fakeGen })) as any;
    expect(r.report.map((f: any) => f.verdict).sort()).toEqual(['ok', 'unanchored']);
    expect(r.factUpdateProposalIds).toEqual([]);
  });

  it('本卡沒有事實 → 不呼叫模型，report 空陣列', async () => {
    const card = await createCard({ projectId: pid, type: 'lore', title: '空事實校準測試' });
    await updateCard(card.id, { status: 'canon' });
    const ch = await createChapter({ projectId: pid, title: '校準章四' });
    await patchChapter(ch.id, 1, { bodyMd: '空事實校準測試出現在這裡。' });
    let called = false;
    const fakeGen: GenJsonFn = async () => { called = true; return { report: [] }; };
    const r = (await runCalibrate({ cardId: card.id, gen: fakeGen })) as any;
    expect(called).toBe(false);
    expect(r.report).toEqual([]);
  });

  it('沒有任何正文提及本卡（別名也沒有）→ 不呼叫模型，report 空陣列', async () => {
    const card = await createCard({ projectId: pid, type: 'lore', title: '沒被提及校準測試' });
    await addFact({ cardId: card.id, text: '一句事實' });
    await updateCard(card.id, { status: 'canon' });
    let called = false;
    const fakeGen: GenJsonFn = async () => { called = true; return { report: [] }; };
    const r = (await runCalibrate({ cardId: card.id, gen: fakeGen })) as any;
    expect(called).toBe(false);
    expect(r.report).toEqual([]);
  });

  it('別名命中也算相關正文（不只正名）', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '本名校準測試', aliases: ['小名校準'] });
    const fact = await addFact({ cardId: card.id, text: '一句事實' });
    await updateCard(card.id, { status: 'canon' });
    const ch = await createChapter({ projectId: pid, title: '校準章五' });
    await patchChapter(ch.id, 1, { bodyMd: '大家都叫他小名校準，從不提正式稱呼。' });
    let seenUser = '';
    const fakeGen: GenJsonFn = async ({ user }) => { seenUser = user; return { report: [] }; };
    await runCalibrate({ cardId: card.id, gen: fakeGen });
    expect(seenUser).toContain('小名校準');
  });

  it('模型幻覺 factId（不屬本卡）不採信，不進 report', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '幻覺校準測試' });
    await addFact({ cardId: card.id, text: '一句事實' });
    await updateCard(card.id, { status: 'canon' });
    const ch = await createChapter({ projectId: pid, title: '校準章六' });
    await patchChapter(ch.id, 1, { bodyMd: '幻覺校準測試出場。' });
    const fakeGen: GenJsonFn = async () => ({
      report: [{ factId: '00000000-0000-0000-0000-000000000000', verdict: 'violation', reason: 'x' }],
    });
    const r = (await runCalibrate({ cardId: card.id, gen: fakeGen })) as any;
    expect(r.report).toEqual([]);
    expect(r.factUpdateProposalIds).toEqual([]);
  });

  it('模型呼叫失敗 → 回 {error}，不拋例外、不建立提案', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '失敗校準測試' });
    await addFact({ cardId: card.id, text: '一句事實' });
    await updateCard(card.id, { status: 'canon' });
    const ch = await createChapter({ projectId: pid, title: '校準章七' });
    await patchChapter(ch.id, 1, { bodyMd: '失敗校準測試出場。' });
    const throwingGen: GenJsonFn = async () => { throw new Error('模型掛了'); };
    const r = (await runCalibrate({ cardId: card.id, gen: throwingGen })) as any;
    expect(r.error).toContain('模型掛了');
  });

  it('卡不存在 → {error}', async () => {
    const r = (await runCalibrate({ cardId: '00000000-0000-0000-0000-000000000000' })) as any;
    expect(r.error).toBeTruthy();
  });
});

describe('POST /api/cards/:id/calibrate', () => {
  const H = { 'content-type': 'application/json', authorization: 'Bearer dev-token' };

  it('卡不存在 → 404', async () => {
    const { POST } = await import('@/app/api/cards/[id]/calibrate/route');
    const res = await POST(
      new Request('http://x/c', { method: 'POST', headers: H }),
      { params: Promise.resolve({ id: '00000000-0000-0000-0000-000000000000' }) },
    );
    expect(res.status).toBe(404);
  });

  it('卡存在但無 GEMINI_API_KEY 環境 → 502 CALIBRATE_FAILED（走真正模型呼叫路徑，非 422）', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '路由校準測試' });
    await addFact({ cardId: card.id, text: '一句事實' });
    await updateCard(card.id, { status: 'canon' });
    const ch = await createChapter({ projectId: pid, title: '校準路由章' });
    await patchChapter(ch.id, 1, { bodyMd: '路由校準測試出場。' });

    const { POST } = await import('@/app/api/cards/[id]/calibrate/route');
    const res = await POST(
      new Request('http://x/c', { method: 'POST', headers: H }),
      { params: Promise.resolve({ id: card.id }) },
    );
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error.code).toBe('CALIBRATE_FAILED');
  });
});

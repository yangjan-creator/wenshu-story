import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createProject } from '@/lib/repos/projects';
import { createCard, updateCard } from '@/lib/repos/cards';
import { addFact } from '@/lib/repos/facts';
import { createChapter, patchChapter, getChapter } from '@/lib/repos/chapters';
import { createProposal, getProposal, rejectProposal } from '@/lib/repos/proposals';
import { reviseByFeedback } from '@/lib/modes/revise-by-feedback';
import type { GenFn } from '@/lib/gemini';

// 提案卡「照反饋修正重寫」：老爹針對這拍寫的反饋回爐重寫，不需要先有一致性審查矛盾——
// 跟 revise-by-findings 差異只在適用 gate（不查 violations）。

const H = { 'content-type': 'application/json', authorization: 'Bearer dev-token' };

let pid: string;
beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: '照反饋重寫測試書' })).id;
});

async function setupChapterWithBeat() {
  const card = await createCard({ projectId: pid, type: 'character', title: '澈' });
  await addFact({ cardId: card.id, text: '皇宮內人見人愛的最小的皇子' });
  await updateCard(card.id, { status: 'canon' });
  const ch0 = await createChapter({ projectId: pid, title: '反饋重寫測試章' + Math.random() });
  await patchChapter(ch0.id, 1, { outlineMd: '大綱', beats: [{ no: 1, summary: '拍', card_refs: [card.id] }] });
  return (await getChapter(ch0.id))!;
}

describe('reviseByFeedback（lib）：照反饋修正重寫', () => {
  it('pending 的帶拍新寫提案（無需矛盾）→ 新提案取代舊提案，反饋真的進了 prompt', async () => {
    const ch = await setupChapterWithBeat();
    const old = await createProposal({
      projectId: pid, kind: 'text-append', targetId: ch.id,
      payload: { text: '舊版草稿的內容，這段太平淡。', beat_no: 1 },
    });

    let capturedUser = '';
    const fakeGen: GenFn = async ({ user }) => { capturedUser = user; return { text: '重寫後正文，加了衝突。' }; };

    const r = await reviseByFeedback({ proposal: old, chapter: ch, feedback: '這段太平淡，加點衝突', gen: fakeGen });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error('unreachable');
    expect(r.proposal.status).toBe('pending');
    expect(r.proposal.payload.beat_no).toBe(1);
    expect(r.proposal.kind).toBe('text-append');
    expect(r.replacedProposalId).toBe(old.id);

    expect(capturedUser).toContain('舊版草稿的內容，這段太平淡。');
    expect(capturedUser).toContain('這段太平淡，加點衝突');
    expect((await getProposal(old.id))!.status).toBe('rejected'); // 舊提案已退場
  });

  it('先立後破：生成失敗（gen 拋錯）時舊提案仍維持 pending', async () => {
    const ch = await setupChapterWithBeat();
    const old = await createProposal({
      projectId: pid, kind: 'text-append', targetId: ch.id,
      payload: { text: '舊版草稿。', beat_no: 1 },
    });
    const failingGen: GenFn = async () => { throw new Error('gen boom'); };

    await expect(
      reviseByFeedback({ proposal: old, chapter: ch, feedback: '改一下', gen: failingGen }),
    ).rejects.toThrow('gen boom');

    expect((await getProposal(old.id))!.status).toBe('pending');
  });
});

describe('POST /api/proposals/:id/revise-by-feedback', () => {
  async function postFeedback(id: string, body: unknown) {
    const { POST } = await import('@/app/api/proposals/[id]/revise-by-feedback/route');
    return POST(new Request('http://x', { method: 'POST', headers: H, body: JSON.stringify(body) }), {
      params: Promise.resolve({ id }),
    });
  }

  it('空 feedback（trim 後為空）→ 400', async () => {
    const ch = await setupChapterWithBeat();
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: 'x', beat_no: 1 } });
    const res = await postFeedback(p.id, { feedback: '   ' });
    expect(res.status).toBe(400);
  });

  it('超長 feedback（>2000 字）→ 400', async () => {
    const ch = await setupChapterWithBeat();
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: 'x', beat_no: 1 } });
    const res = await postFeedback(p.id, { feedback: 'x'.repeat(2001) });
    expect(res.status).toBe(400);
  });

  it('提案已不是 pending → 400 NOT_ELIGIBLE / not_pending', async () => {
    const ch = await setupChapterWithBeat();
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: 'x', beat_no: 1 } });
    await rejectProposal(p.id);
    const res = await postFeedback(p.id, { feedback: '改一下這段' });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe('NOT_ELIGIBLE');
    expect(body.error.reason).toBe('not_pending');
  });

  it('非 text-append（如 text-revision）→ 400 NOT_ELIGIBLE / wrong_kind', async () => {
    const ch = await setupChapterWithBeat();
    const p = await createProposal({
      projectId: pid, kind: 'text-revision', targetId: ch.id, payload: { anchor_quote: 'a', replacement: 'b' },
    });
    const res = await postFeedback(p.id, { feedback: '改一下這段' });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe('NOT_ELIGIBLE');
    expect(body.error.reason).toBe('wrong_kind');
  });

  it('text-append 但沒有 beat_no → 400 NOT_ELIGIBLE / wrong_kind', async () => {
    const ch = await setupChapterWithBeat();
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch.id, payload: { text: 'x' } });
    const res = await postFeedback(p.id, { feedback: '改一下這段' });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe('NOT_ELIGIBLE');
    expect(body.error.reason).toBe('wrong_kind');
  });
});

import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createHash } from 'node:crypto';
import { createProject } from '@/lib/repos/projects';
import { createCard, updateCard, getCardWithFacts } from '@/lib/repos/cards';
import { addFact } from '@/lib/repos/facts';
import { createChapter, patchChapter, getChapter } from '@/lib/repos/chapters';
import { createProposal, acceptProposal, getProposal } from '@/lib/repos/proposals';
import { selectFacts } from '@/lib/constraints';
import { assembleDraftBeat } from '@/lib/assembler';
import { reindexProject } from '@/lib/rag';
import { pool } from '@/lib/db';
import type { Embedder } from '@/lib/gemini';

// SPEC_原子事實治理 §6 fact-update 提案：演進走提案，不直改卡——舊事實不刪不改，
// status='superseded'＋superseded_by 指向新事實；superseded 事實退出索引與約束包。

const fakeEmbed: Embedder = async (texts) =>
  texts.map((t) => {
    const h = createHash('sha256').update(t).digest();
    return Array.from({ length: 768 }, (_, i) => (h[i % 32] - 128) / 128);
  });

let pid: string;
beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: 'fact-update 測試書' })).id;
});

describe('acceptProposal（kind=fact-update）', () => {
  it('有 factId → 舊事實 superseded＋superseded_by 指向新事實；新事實 active、tags 沿用、evidence=anchored', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '澈' });
    const oldFact = await addFact({ cardId: card.id, text: '皇宮內人見人愛的最小的皇子', tags: ['#性格'] });
    await updateCard(card.id, { status: 'canon' });
    const ch = await createChapter({ projectId: pid, title: '演進章' });

    const p = await createProposal({
      projectId: pid, kind: 'fact-update', targetType: 'card', targetId: card.id,
      payload: {
        cardId: card.id, factId: oldFact.id, newText: '澈已被冊立為太子',
        evidence: { kind: 'anchored', chapterId: ch.id, quote: '澈終於被冊立為太子' },
        origin: 'consistency-check',
      },
      author: 'gemini',
    });

    const r = await acceptProposal(p.id);
    expect(r.ok).toBe(true);
    expect((await getProposal(p.id))!.status).toBe('applied');

    const oldRow = (await pool.query(`select * from card_facts where id=$1`, [oldFact.id])).rows[0];
    expect(oldRow.status).toBe('superseded');
    expect(oldRow.superseded_by).toBeTruthy();

    const cardNow = (await getCardWithFacts(card.id))!;
    const newFact = cardNow.facts.find((f) => f.text === '澈已被冊立為太子');
    expect(newFact).toBeTruthy();
    expect(newFact!.tags).toEqual(['#性格']); // tags 沿用舊條
    expect(newFact!.evidence.kind).toBe('anchored');
    expect(newFact!.evidence.quote).toBe('澈終於被冊立為太子');
    expect(oldRow.superseded_by).toBe(newFact!.id);

    // active-only 查詢（getCardWithFacts）不再回舊事實
    expect(cardNow.facts.some((f) => f.id === oldFact.id)).toBe(false);
  });

  it('factId=null（新增事實，非取代）→ 直接入卡，不動任何舊事實', async () => {
    const card = await createCard({ projectId: pid, type: 'lore', title: '新增測試卡' });
    await updateCard(card.id, { status: 'canon' });
    const p = await createProposal({
      projectId: pid, kind: 'fact-update', targetType: 'card', targetId: card.id,
      payload: { cardId: card.id, factId: null, newText: '全新事實條', evidence: { kind: 'inferred' }, origin: 'calibrate' },
      author: 'gemini',
    });
    const r = await acceptProposal(p.id);
    expect(r.ok).toBe(true);
    const cardNow = (await getCardWithFacts(card.id))!;
    expect(cardNow.facts.some((f) => f.text === '全新事實條')).toBe(true);
  });

  it('factId 指向不存在的事實 → conflict（fact_gone）', async () => {
    const card = await createCard({ projectId: pid, type: 'lore', title: '壞事實測試卡' });
    const p = await createProposal({
      projectId: pid, kind: 'fact-update', targetType: 'card', targetId: card.id,
      payload: { cardId: card.id, factId: '00000000-0000-0000-0000-000000000000', newText: 'x', evidence: {}, origin: 'manual' },
      author: 'gemini',
    });
    const r = await acceptProposal(p.id);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toBe('fact_gone');
    expect((await getProposal(p.id))!.status).toBe('conflict');
  });
});

describe('superseded 事實退出索引與約束包', () => {
  it('reindexProject：superseded 後舊事實 chunk 被移除，新事實 chunk 出現', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '索引測試卡' });
    const oldFact = await addFact({ cardId: card.id, text: '索引舊事實內容獨特字串' });
    await updateCard(card.id, { status: 'canon' });
    await reindexProject(pid, fakeEmbed);
    const before = await pool.query(`select text from chunks where project_id=$1 and text like '%索引舊事實內容獨特字串%'`, [pid]);
    expect(before.rows.length).toBeGreaterThan(0);

    const p = await createProposal({
      projectId: pid, kind: 'fact-update', targetType: 'card', targetId: card.id,
      payload: { cardId: card.id, factId: oldFact.id, newText: '索引新事實內容獨特字串', evidence: { kind: 'manual' }, origin: 'manual' },
      author: 'gemini',
    });
    expect((await acceptProposal(p.id)).ok).toBe(true);
    await reindexProject(pid, fakeEmbed);

    const afterOld = await pool.query(`select text from chunks where project_id=$1 and text like '%索引舊事實內容獨特字串%'`, [pid]);
    expect(afterOld.rows.length).toBe(0); // 舊事實退出索引
    const afterNew = await pool.query(`select text from chunks where project_id=$1 and text like '%索引新事實內容獨特字串%'`, [pid]);
    expect(afterNew.rows.length).toBeGreaterThan(0); // 新事實進索引
  });

  it('lib/constraints.ts selectFacts 與 assembler 都只看得到新事實，看不到 superseded 舊事實', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '約束包演進測試卡' });
    const oldFact = await addFact({ cardId: card.id, text: '約束包舊事實文字' });
    await updateCard(card.id, { status: 'canon' });
    const ch = await createChapter({ projectId: pid, title: '約束包演進章' });
    await patchChapter(ch.id, 1, { beats: [{ no: 1, summary: '拍', card_refs: [card.id] }] });

    const p = await createProposal({
      projectId: pid, kind: 'fact-update', targetType: 'card', targetId: card.id,
      payload: { cardId: card.id, factId: oldFact.id, newText: '約束包新事實文字', evidence: { kind: 'manual' }, origin: 'manual' },
      author: 'gemini',
    });
    expect((await acceptProposal(p.id)).ok).toBe(true);

    const chNow = (await getChapter(ch.id))!;
    const facts = await selectFacts([card.id], chNow.sort_key);
    expect(facts.some((f) => f.text === '約束包新事實文字')).toBe(true);
    expect(facts.some((f) => f.text === '約束包舊事實文字')).toBe(false);

    const asm = await assembleDraftBeat({ chapter: chNow, beat: chNow.beats[0] });
    expect(asm.user).toContain('約束包新事實文字');
    expect(asm.user).not.toContain('約束包舊事實文字');
  });
});

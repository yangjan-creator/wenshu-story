import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createHash } from 'node:crypto';
import { createProject } from '@/lib/repos/projects';
import { createCard, updateCard } from '@/lib/repos/cards';
import { addFact, updateFact, archiveFact } from '@/lib/repos/facts';
import { createChapter, patchChapter } from '@/lib/repos/chapters';
import { reindexProject, searchProject } from '@/lib/rag';
import type { Embedder } from '@/lib/gemini';

// 決定性假 embedder（不打網路）：同文→同向量（距離 0），驗管線非驗語意。
const fakeEmbed: Embedder = async (texts) =>
  texts.map((t) => {
    const h = createHash('sha256').update(t).digest();
    return Array.from({ length: 768 }, (_, i) => (h[i % 32] - 128) / 128);
  });

let pid: string;
let chiyaoId: string;
let factIds: string[] = [];

beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: 'RAG測試書' })).id;
  const c = await createCard({ projectId: pid, type: 'character', title: '赤瑤' });
  chiyaoId = c.id;
  const f1 = await addFact({ cardId: c.id, text: '鳳凰之後，妖族正統繼承者', tags: ['#血脈'] });
  const f2 = await addFact({ cardId: c.id, text: '銅貝是市集流通的貨幣', tags: ['#貨幣'] });
  factIds = [f1.id, f2.id];
  await updateCard(c.id, { status: 'canon' }); // 只有正典進索引
  const econ = await createCard({ projectId: pid, type: 'term', title: '衍金經濟' });
  await addFact({ cardId: econ.id, text: '衍金以重量計價，一銖換百銅貝', tags: ['#貨幣', '#衍金'] });
  await updateCard(econ.id, { status: 'canon' });
  const ch = await createChapter({ projectId: pid, title: '離宮' });
  await patchChapter(ch.id, 1, { bodyMd: '天崩了一角，血色的異相掛在皇都上空整整三日。\n\n澈站在凌霄殿的偏廊上。' });
});

describe('RAG（R-1~R-4/R-6）', () => {
  it('索引：canon 卡事實條＋章正文入庫；draft 卡不進', async () => {
    const draft = await createCard({ projectId: pid, type: 'object', title: '草稿卡' });
    await addFact({ cardId: draft.id, text: '不該被索引的內容' });
    const r = await reindexProject(pid, fakeEmbed);
    expect(r.total).toBeGreaterThanOrEqual(4); // 3 事實條 + 1 章塊
    const hits = await searchProject(pid, { q: '不該被索引的內容', embedder: fakeEmbed });
    expect(hits.every((h) => !h.text.includes('不該被索引'))).toBe(true);
  });

  it('🔴 增量：只重算變更那一塊；再跑零變更', async () => {
    const again = await reindexProject(pid, fakeEmbed);
    expect(again.added + again.updated + again.removed).toBe(0); // 冪等
    await updateFact(factIds[0], { text: '鳳凰之後——妖族正統，四凶最想抹除的秘密' });
    const after = await reindexProject(pid, fakeEmbed);
    expect(after.updated).toBe(1);
    expect(after.added).toBe(0);
  });

  it('封存事實條 → 退出索引', async () => {
    await archiveFact(factIds[1]);
    const r = await reindexProject(pid, fakeEmbed);
    expect(r.removed).toBeGreaterThanOrEqual(1);
    const hits = await searchProject(pid, { tags: ['#貨幣'] });
    expect(hits.every((h) => !h.text.includes('銅貝是市集'))).toBe(true);
  });

  it('向量：同文查詢命中自己（管線通）', async () => {
    const hits = await searchProject(pid, { q: '【赤瑤·人物】鳳凰之後——妖族正統，四凶最想抹除的秘密', embedder: fakeEmbed });
    expect(hits[0]?.text).toContain('四凶最想抹除');
    expect(hits[0]?.via).toContain('vector');
  });

  it('tag 精撈：#貨幣 跨卡整組命中（不靠向量）', async () => {
    const hits = await searchProject(pid, { tags: ['#貨幣'] });
    expect(hits.some((h) => h.text.includes('一銖換百銅貝'))).toBe(true);
    expect(hits[0].via).toContain('tag');
  });

  it('關鍵詞 trgm：字面命中章正文', async () => {
    const hits = await searchProject(pid, { q: '血色的異相掛在皇都上空', embedder: fakeEmbed });
    expect(hits.some((h) => h.source_type === 'chapter' && h.text.includes('血色的異相'))).toBe(true);
  });

  it('entity 頻道：查詢含卡名整串 → 該卡事實條最先撈進來，不被文風卡蓋過', async () => {
    await addFact({ cardId: chiyaoId, text: '絕技鳳焰穿雲' });
    const style = await createCard({ projectId: pid, type: 'style', title: '文風卡' });
    await addFact({ cardId: style.id, text: '寫戰鬥場面時，招式名稱要短促有力，絕技出招不拖泥帶水' });
    await updateCard(style.id, { status: 'canon' });
    await reindexProject(pid, fakeEmbed);
    const hits = await searchProject(pid, { q: '赤瑤的絕技是什麼', embedder: fakeEmbed });
    expect(hits[0]?.source_id).toBe(chiyaoId);
    expect(hits[0]?.via).toContain('entity');
  });

  it('entity 頻道：查詢含別名整串也算命中', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '鳳凰真身', aliases: ['鳳凰之後'] });
    await addFact({ cardId: card.id, text: '上古鳳凰轉世，身世成謎' });
    await updateCard(card.id, { status: 'canon' });
    await reindexProject(pid, fakeEmbed);
    const hits = await searchProject(pid, { q: '鳳凰之後的來歷', embedder: fakeEmbed });
    expect(hits[0]?.source_id).toBe(card.id);
    expect(hits[0]?.via).toContain('entity');
    expect(hits[0]?.text).toContain('上古鳳凰轉世');
  });
});

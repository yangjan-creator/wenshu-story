import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createHash } from 'node:crypto';
import { createProject } from '@/lib/repos/projects';
import { createCard, updateCard } from '@/lib/repos/cards';
import { addFact } from '@/lib/repos/facts';
import { createChapter, patchChapter, getChapter, listChapters } from '@/lib/repos/chapters';
import { createProposal, acceptProposal, getProposal } from '@/lib/repos/proposals';
import { reindexProject } from '@/lib/rag';
import { routeIntent } from '@/lib/router';
import { answerQuestion } from '@/lib/modes/ask';
import type { Embedder, GenJsonFn } from '@/lib/gemini';

const fakeEmbed: Embedder = async (texts) =>
  texts.map((t) => {
    const h = createHash('sha256').update(t).digest();
    return Array.from({ length: 768 }, (_, i) => (h[i % 32] - 128) / 128);
  });

let pid: string;

beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: '對話工作框測試書' })).id;
});

describe('router（§6.3.2 Lite 模型意圖路由）', () => {
  it('複合句「拆章＋多生劇情點」→ 一個 split-chapter 動作', async () => {
    const genJson: GenJsonFn = async () => ({
      actions: [{ mode: 'split-chapter', params: { instruction: '這章太薄弱編成兩章，主線多生兩個劇情點' } }],
      confidence: 0.92,
      clarify_question: null,
    });
    const r = await routeIntent({
      text: '這章薄弱，編成兩章，主線多生兩個劇情點',
      context: { chapterTitle: '離宮', beatCount: 4 },
      genJson,
    });
    expect(r.actions).toHaveLength(1);
    expect(r.actions[0].mode).toBe('split-chapter');
    expect(r.clarify_question).toBeNull();
  });

  it('低信心 → 反問回來，不亂做', async () => {
    const genJson: GenJsonFn = async () => ({
      actions: [],
      confidence: 0.3,
      clarify_question: '你是要改這章的哪個部分？能講清楚一點嗎？',
    });
    const r = await routeIntent({ text: '弄一下', context: {}, genJson });
    expect(r.actions).toHaveLength(0);
    expect(r.clarify_question).toBeTruthy();
  });

  it('連續兩次壞形狀 → 安全反問 fallback（重試恰好一次）', async () => {
    let calls = 0;
    const genJson: GenJsonFn = async () => {
      calls++;
      return { actions: 'not-an-array', weird_field: true }; // 缺 confidence/clarify_question＋多欄，必 zod 拒
    };
    const r = await routeIntent({ text: '???', context: {}, genJson });
    expect(calls).toBe(2);
    expect(r).toEqual({ actions: [], confidence: 0, clarify_question: '我沒聽懂，能換個說法嗎？' });
  });
});

describe('chapter-split applier（Plan 06 §8.1）', () => {
  it('接受＝改本章＋插新章＋beats 重編號＋新劇情點插入', async () => {
    const ch0 = await createChapter({ projectId: pid, title: '離宮' });
    const r0 = await patchChapter(ch0.id, 1, {
      outlineMd: '澈自願離宮尋鏡',
      beats: [
        { no: 1, summary: '天降異相' },
        { no: 2, summary: '鬼谷子占卦' },
        { no: 3, summary: '澈啟程' },
        { no: 4, summary: '離宮回望' },
      ],
    });
    expect(r0.ok).toBe(true);
    const ch = (await getChapter(ch0.id))!;

    const p = await createProposal({
      projectId: pid, kind: 'chapter-split', targetId: ch.id,
      payload: {
        chapter_a: { title: '離宮·上', outline: '異相與占卦', beats: [{ no: 1, summary: '天降異相' }, { no: 2, summary: '鬼谷子占卦' }] },
        chapter_b: { title: '離宮·下', outline: '啟程與回望', beats: [{ no: 3, summary: '澈啟程' }, { no: 4, summary: '離宮回望' }] },
        new_plot_points: [
          { into: 'a', after_no: 1, summary: '皇都民心浮動' },
          { into: 'b', after_no: 3, summary: '護難民營孤兒相送' },
        ],
        seam_note: '占卦後、啟程前分家',
        base_version: ch.version,
      },
    });

    const applied = await acceptProposal(p.id);
    expect(applied.ok).toBe(true);

    const all = await listChapters(pid);
    const a = all.find((c) => c.id === ch.id)!;
    const bIdx = all.findIndex((c) => c.id === ch.id) + 1;
    const b = all[bIdx];

    expect(a.title).toBe('離宮·上');
    expect(b.title).toBe('離宮·下');
    expect(b.display_no).toBe((a.display_no ?? 0) + 1); // 🔴 顯示號位移：緊接在原章之後

    expect(a.beats.map((x: any) => x.no)).toEqual([1, 2, 3]);
    expect(a.beats.map((x: any) => x.summary)).toEqual(['天降異相', '皇都民心浮動', '鬼谷子占卦']);
    expect(b.beats.map((x: any) => x.no)).toEqual([1, 2, 3]);
    expect(b.beats.map((x: any) => x.summary)).toEqual(['澈啟程', '護難民營孤兒相送', '離宮回望']);
  });

  it('base_version 過期 → conflict，不硬套', async () => {
    const ch0 = await createChapter({ projectId: pid, title: '另一章' });
    await patchChapter(ch0.id, 1, { beats: [{ no: 1, summary: 'X' }, { no: 2, summary: 'Y' }] });
    const ch = (await getChapter(ch0.id))!;

    const p = await createProposal({
      projectId: pid, kind: 'chapter-split', targetId: ch.id,
      payload: {
        chapter_a: { title: 'A', outline: '', beats: [{ no: 1, summary: 'X' }] },
        chapter_b: { title: 'B', outline: '', beats: [{ no: 2, summary: 'Y' }] },
        new_plot_points: [],
        seam_note: '',
        base_version: ch.version - 1, // 故意過期
      },
    });

    const r = await acceptProposal(p.id);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toBe('stale_outline');
    expect((await getProposal(p.id))!.status).toBe('conflict');
  });
});

describe('ask（純答詢附出處）', () => {
  it('quote 是片段子字串 → 保留；quote 不在片段裡 → 丟棄', async () => {
    const card = await createCard({ projectId: pid, type: 'term', title: '衍金' });
    await addFact({ cardId: card.id, text: '衍金以重量計價，一銖換百銅貝' });
    await updateCard(card.id, { status: 'canon' });
    await reindexProject(pid, fakeEmbed);

    const genJson: GenJsonFn = async () => ({
      answer: '衍金以重量計價。',
      sources: [{ quote: '衍金以重量計價' }, { quote: '完全不存在於片段的句子' }],
    });
    const r = await answerQuestion({ projectId: pid, question: '衍金怎麼計價？', genJson, embedder: fakeEmbed });
    expect(r.answer).toBe('衍金以重量計價。');
    expect(r.sources).toEqual([{ text: '衍金以重量計價' }]);
  });

  it('零命中（專案沒索引任何東西）→ 直答查無資料，不呼叫模型硬答', async () => {
    const emptyPid = (await createProject({ name: '空專案（無索引）' })).id;
    const r = await answerQuestion({ projectId: emptyPid, question: '隨便問個問題', embedder: fakeEmbed });
    expect(r.answer).toBe('設定庫裡查不到相關內容');
    expect(r.sources).toEqual([]);
  });
});

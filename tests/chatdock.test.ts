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
import { generateInsertChapterProposal } from '@/lib/modes/insert-chapter';
import { generateRestructureProposal } from '@/lib/modes/restructure-chapters';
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

  // 2026-07-13 老爹實際失敗語句：原本誤路由到 split-chapter 或反問；新增 insert-chapter 意圖收斂。
  it('「第二章和第三章中間感覺劇情有斷裂」→ insert-chapter，position=3 補橋（不是 split-chapter）', async () => {
    const genJson: GenJsonFn = async () => ({
      actions: [{ mode: 'insert-chapter', params: { position: 3, hint: '銜接第二章結尾與第三章開頭的斷裂' } }],
      confidence: 0.85,
      clarify_question: null,
    });
    const r = await routeIntent({ text: '第二章和第三章中間感覺劇情有斷裂', context: {}, genJson });
    expect(r.actions).toHaveLength(1);
    expect(r.actions[0].mode).toBe('insert-chapter');
    expect(r.actions[0].params.position).toBe(3);
    expect(r.clarify_question).toBeNull();
  });

  it('「我需要你補充一個新的第三章」→ insert-chapter，position=3 指定新章位置', async () => {
    const genJson: GenJsonFn = async () => ({
      actions: [{ mode: 'insert-chapter', params: { position: 3, hint: '補充新的第三章內容' } }],
      confidence: 0.9,
      clarify_question: null,
    });
    const r = await routeIntent({ text: '我需要你補充一個新的第三章', context: {}, genJson });
    expect(r.actions).toHaveLength(1);
    expect(r.actions[0].mode).toBe('insert-chapter');
    expect(r.actions[0].params.position).toBe(3);
    expect(r.clarify_question).toBeNull();
  });

  // 2026-07-13 老爹實際失敗語句：原本誤路由到 revise-span/反問；新增 restructure-chapters 意圖收斂。
  it('「第二章到第五章…有重複的、有順序的各種問題…重新整理這幾章的結構」→ restructure-chapters，fromNo=2 toNo=5', async () => {
    const genJson: GenJsonFn = async () => ({
      actions: [
        {
          mode: 'restructure-chapters',
          params: { fromNo: 2, toNo: 5, instruction: '有重複的內容、順序有問題，需要重新整理這幾章的結構' },
        },
      ],
      confidence: 0.88,
      clarify_question: null,
    });
    const r = await routeIntent({
      text: '第二章到第五章，我覺得有重複的、有順序的各種問題。我希望你認認真真的重新整理這幾章的結構',
      context: {},
      genJson,
    });
    expect(r.actions).toHaveLength(1);
    expect(r.actions[0].mode).toBe('restructure-chapters');
    expect(r.actions[0].params.fromNo).toBe(2);
    expect(r.actions[0].params.toNo).toBe(5);
    expect(r.clarify_question).toBeNull();
  });

  it('restructure-chapters 範圍超過 8 章 → 反問縮小範圍，不硬做', async () => {
    const genJson: GenJsonFn = async () => ({
      actions: [{ mode: 'restructure-chapters', params: { fromNo: 1, toNo: 12, instruction: '整本書都亂' } }],
      confidence: 0.8,
      clarify_question: null,
    });
    const r = await routeIntent({ text: '第一章到第十二章都亂', context: {}, genJson });
    expect(r.actions).toHaveLength(0);
    expect(r.clarify_question).toMatch(/縮小範圍/);
  });

  it('restructure-chapters 缺 fromNo/toNo → 反問，不猜範圍（不像 insert-chapter 的 hint 會兜底）', async () => {
    const genJson: GenJsonFn = async () => ({
      actions: [{ mode: 'restructure-chapters', params: { instruction: '這幾章順序都亂了' } }],
      confidence: 0.75,
      clarify_question: null,
    });
    const r = await routeIntent({ text: '這幾章順序都亂了', context: {}, genJson });
    expect(r.actions).toHaveLength(0);
    expect(r.clarify_question).toBeTruthy();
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

describe('insert-chapter mode（錨點解析＋提案生成）', () => {
  let pid2: string;
  let ch1: Awaited<ReturnType<typeof createChapter>>;
  let ch2: Awaited<ReturnType<typeof createChapter>>;
  let ch3: Awaited<ReturnType<typeof createChapter>>;

  beforeAll(async () => {
    pid2 = (await createProject({ name: '插章測試書' })).id;
    ch1 = await createChapter({ projectId: pid2, title: '第一章' });
    ch2 = await createChapter({ projectId: pid2, title: '第二章' });
    ch3 = await createChapter({ projectId: pid2, title: '第三章' });
    await patchChapter(ch2.id, ch2.version, { outlineMd: '主角決意離開故里' });
    await patchChapter(ch3.id, ch3.version, { outlineMd: '主角抵達京城，初遇對手' });
  });

  it('position=3（插在第二/三章之間）→ 解出 afterChapterId=第二章', async () => {
    const genJson: GenJsonFn = async () => ({
      title: '過渡之章',
      outline_md: '主角在路上遭遇變故，鋪墊京城初遇',
      beats: [{ no: 1, summary: '啟程' }, { no: 2, summary: '遇險' }],
    });
    const r = await generateInsertChapterProposal({ projectId: pid2, position: 3, hint: '銜接離鄉與抵京之間的斷裂', genJson });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.kind).toBe('chapter-insert');
    expect(r.proposal.payload.afterChapterId).toBe(ch2.id);
    expect(r.proposal.payload.title).toBe('過渡之章');
    expect(r.proposal.payload.beats).toHaveLength(2);
  });

  it('position=1（全書最前）→ afterChapterId=null', async () => {
    const genJson: GenJsonFn = async () => ({ title: '序章', outline_md: '開篇引子', beats: [{ no: 1, summary: '引子' }] });
    const r = await generateInsertChapterProposal({ projectId: pid2, position: 1, hint: '補一個開篇序章', genJson });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.payload.afterChapterId).toBeNull();
  });

  it('afterTitle 命中章名 → 解出對應錨點', async () => {
    const genJson: GenJsonFn = async () => ({ title: '橋接章', outline_md: '橋接內容', beats: [{ no: 1, summary: 'x' }] });
    const r = await generateInsertChapterProposal({ projectId: pid2, afterTitle: '第二章', hint: '補在第二章之後', genJson });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.payload.afterChapterId).toBe(ch2.id);
  });

  it('章號超界（解不出錨點）→ 回反問訊息、不呼叫模型、不建提案', async () => {
    const genJson: GenJsonFn = async () => { throw new Error('不該呼叫模型：錨點解不出來就該提早回反問'); };
    const r = await generateInsertChapterProposal({ projectId: pid2, position: 99, hint: '亂插', genJson });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.message).toMatch(/插在哪/);
  });
});

describe('chapter-insert applier（對話框插章意圖）', () => {
  it('接受＝插在錨點之後＋outline/beats 落地＋顯示章號位移＋新章未確認（S1 閘門天然擋）', async () => {
    const pid3 = (await createProject({ name: '插章 applier 測試書' })).id;
    const a = await createChapter({ projectId: pid3, title: 'A' });
    const b = await createChapter({ projectId: pid3, title: 'B' });

    const p = await createProposal({
      projectId: pid3, kind: 'chapter-insert', targetId: a.id,
      payload: { afterChapterId: a.id, title: '新插章', outline_md: '銜接 A 與 B', beats: [{ no: 1, summary: '過渡拍' }] },
    });

    const applied = await acceptProposal(p.id);
    expect(applied.ok).toBe(true);

    const all = await listChapters(pid3);
    expect(all.map((c) => c.title)).toEqual(['A', '新插章', 'B']);
    const inserted = all.find((c) => c.title === '新插章')!;
    expect(inserted.display_no).toBe(2);
    expect(inserted.outline_md).toBe('銜接 A 與 B');
    expect(inserted.beats).toEqual([{ no: 1, summary: '過渡拍' }]);
    expect(inserted.flags?.outline_confirmed).not.toBe(true);
  });

  it('afterChapterId=null → 插在全書最前，原章顯示號位移', async () => {
    const pid4 = (await createProject({ name: '插章最前測試書' })).id;
    const a = await createChapter({ projectId: pid4, title: 'A' });

    const p = await createProposal({
      projectId: pid4, kind: 'chapter-insert', targetId: a.id,
      payload: { afterChapterId: null, title: '序章', outline_md: '開篇', beats: [{ no: 1, summary: '引子' }] },
    });

    const applied = await acceptProposal(p.id);
    expect(applied.ok).toBe(true);

    const all = await listChapters(pid4);
    expect(all.map((c) => c.title)).toEqual(['序章', 'A']);
    expect(all[0].display_no).toBe(1);
    expect(all[1].display_no).toBe(2);
  });
});

describe('restructure-chapters mode（跨章結構重整：範圍解析＋只出有變更的提案）', () => {
  let pidR: string;
  let rc2: Awaited<ReturnType<typeof createChapter>>;
  let rc3: Awaited<ReturnType<typeof createChapter>>;

  beforeAll(async () => {
    pidR = (await createProject({ name: '結構重整測試書' })).id;
    await createChapter({ projectId: pidR, title: '第一章' });
    rc2 = await createChapter({ projectId: pidR, title: '第二章' });
    rc3 = await createChapter({ projectId: pidR, title: '第三章' });
    await patchChapter(rc2.id, rc2.version, {
      outlineMd: '主角遇見對手，對手離開',
      beats: [{ no: 1, summary: '初遇對手' }, { no: 2, summary: '對手離開' }],
    });
    await patchChapter(rc3.id, rc3.version, {
      outlineMd: '對手離開（跟第二章重複）',
      beats: [{ no: 1, summary: '對手離開' }],
    });
  });

  it('只回傳「有變更」的章節提案；沒問題的章節不出提案', async () => {
    const genJson: GenJsonFn = async () => ({
      chapters: [
        {
          chapterId: rc3.id,
          title: '第三章',
          outline_md: '對手事件收尾，不重複第二章',
          beats: [{ no: 1, summary: '主角處理對手離開後的餘波' }],
          reason: '第二、三章講同一件事，第三章改講後續，避免重複',
        },
      ],
      notes: '第二、三章重複描述「對手離開」；正文層第三章開頭一句與新大綱矛盾，這次沒動正文，需另外處理。',
    });
    const r = await generateRestructureProposal({
      projectId: pidR, fromNo: 2, toNo: 3, instruction: '第二三章重複', genJson,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposals).toHaveLength(1);
    expect(r.proposals[0].kind).toBe('chapter-restructure');
    expect(r.proposals[0].target_id).toBe(rc3.id);
    expect(r.notes).toMatch(/重複/);
  });

  it('範圍內查無章節 → 回失敗訊息、不呼叫模型', async () => {
    const genJson: GenJsonFn = async () => { throw new Error('不該呼叫模型：範圍內沒章節就該提早回失敗'); };
    const r = await generateRestructureProposal({ projectId: pidR, fromNo: 50, toNo: 55, instruction: 'x', genJson });
    expect(r.ok).toBe(false);
  });
});

// 2026-07-14 老爹拍「重生拍必須尊重已入文正文」：restructure 讀範圍章＋緊鄰章的已入文正文，
// prompt 明標「既成事實」，並教「已離開/死亡/立場已變的人物不可誤植回新拍」。
describe('restructure-chapters mode（讀已入文正文＝既成事實）', () => {
  it('prompt 含鄰章＋範圍章正文節錄，標「既成事實」，system 教人物最新動向以正文為準', async () => {
    const pidP = (await createProject({ name: '正文既成事實測試書' })).id;
    const c1 = await createChapter({ projectId: pidP, title: '第一章' });
    const c2 = await createChapter({ projectId: pidP, title: '第二章' });
    const c3 = await createChapter({ projectId: pidP, title: '第三章' });
    await patchChapter(c1.id, c1.version, { bodyMd: '第一章正文：主角與夥伴甲道別，甲就此離開村莊，此後不再登場。' });
    await patchChapter(c2.id, c2.version, { outlineMd: '主角出發', beats: [{ no: 1, summary: '主角出發' }] });
    await patchChapter(c3.id, c3.version, { outlineMd: '主角遇見甲', beats: [{ no: 1, summary: '主角遇見甲，兩人並肩作戰' }] });

    let seenUser = '';
    let seenSystem = '';
    const genJson: GenJsonFn = async ({ user, system }) => { seenUser = user; seenSystem = system; return { chapters: [], notes: '沒有要改的地方' }; };
    const r = await generateRestructureProposal({ projectId: pidP, fromNo: 2, toNo: 3, instruction: '檢查銜接', genJson });
    expect(r.ok).toBe(true);

    expect(seenUser).toContain('已入文正文（既成事實，新拍不得與之矛盾；人物的最新動向以正文為準）');
    expect(seenUser).toContain('甲就此離開村莊');
    expect(seenUser).toContain('第一章');
    expect(seenSystem).toContain('已經離開／死亡／立場已變');
  });

  it('超預算時（多章長正文）保留所有尾段（最新動向），優先砍頭段', async () => {
    const pidQ = (await createProject({ name: '正文預算測試書' })).id;
    const mk = (k: string) => `HEAD_${k} ` + 'x'.repeat(3000) + ` TAIL_${k}`;
    const chapters = ['前', '二', '三', '四', '五', '後'];
    const created: Record<string, Awaited<ReturnType<typeof createChapter>>> = {};
    for (const k of chapters) created[k] = await createChapter({ projectId: pidQ, title: `章_${k}` });
    for (const k of chapters) await patchChapter(created[k].id, created[k].version, { bodyMd: mk(k) });

    let seenUser = '';
    const genJson: GenJsonFn = async ({ user }) => { seenUser = user; return { chapters: [], notes: '無' }; };
    const r = await generateRestructureProposal({ projectId: pidQ, fromNo: 2, toNo: 5, instruction: '檢查', genJson });
    expect(r.ok).toBe(true);

    for (const k of chapters) expect(seenUser).toContain(`TAIL_${k}`); // 尾段（最新動向）一律保留
    const headCount = chapters.filter((k) => seenUser.includes(`HEAD_${k}`)).length;
    expect(headCount).toBeLessThan(chapters.length); // 預算不夠，至少有頭段被砍
  });
});

describe('chapter-restructure applier（對話框跨章重整意圖）', () => {
  it('接受＝title/outline/beats 落地＋大綱確認自動撤銷（S1 閘門天然擋）', async () => {
    const pidA = (await createProject({ name: '重整 applier 測試書' })).id;
    const a = await createChapter({ projectId: pidA, title: '舊標題' });
    const patched = await patchChapter(a.id, a.version, {
      outlineMd: '舊大綱', beats: [{ no: 1, summary: '舊拍' }], flags: { outline_confirmed: true },
    });
    expect(patched.ok).toBe(true);
    const fresh = (await getChapter(a.id))!;

    const p = await createProposal({
      projectId: pidA, kind: 'chapter-restructure', targetId: a.id,
      payload: {
        title: '新標題', outline_md: '新大綱',
        beats: [{ no: 1, summary: '新拍一' }, { no: 2, summary: '新拍二' }],
        reason: '順序調整', baseVersion: fresh.version,
      },
    });

    const applied = await acceptProposal(p.id);
    expect(applied.ok).toBe(true);

    const ch = (await getChapter(a.id))!;
    expect(ch.title).toBe('新標題');
    expect(ch.outline_md).toBe('新大綱');
    expect(ch.beats.map((b: any) => b.summary)).toEqual(['新拍一', '新拍二']);
    expect(ch.flags?.outline_confirmed).not.toBe(true);
  });

  it('提案建立後章節被別的入口改過（version 領先 payload.baseVersion）→ 仍用當下版本套用，不判 conflict', async () => {
    const pidB = (await createProject({ name: '重整 applier 過期測試書' })).id;
    const b = await createChapter({ projectId: pidB, title: 'B' });

    const p = await createProposal({
      projectId: pidB, kind: 'chapter-restructure', targetId: b.id,
      payload: {
        title: 'B', outline_md: '提案時的大綱',
        beats: [{ no: 1, summary: '提案時的拍' }], reason: 'x', baseVersion: b.version,
      },
    });

    // 提案建立後、接受前，章節被別的入口改過（version 前進，跟 payload.baseVersion 對不上）
    await patchChapter(b.id, b.version, { outlineMd: '別人先改過的大綱' });

    const applied = await acceptProposal(p.id);
    expect(applied.ok).toBe(true); // 用 accept 當下的最新版本 apply，不因 payload.baseVersion 落後而擋

    const ch = (await getChapter(b.id))!;
    expect(ch.outline_md).toBe('提案時的大綱'); // 重整提案內容仍照套用
    expect((await getProposal(p.id))!.status).toBe('applied');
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

// 2026-07-13 prod 實測回歸：真模型把 nullable 欄回 null＋省略 hint → 原本整包被打回「沒聽懂」
describe('router 容錯：null 欄位與缺 hint', () => {
  it('params 帶 null＋缺 hint → 仍路由 insert-chapter，hint 兜底用原句', async () => {
    const fakeGen: GenJsonFn = async () => ({
      actions: [{ mode: 'insert-chapter', params: { position: 3, span: null } }],
      confidence: 0.9, clarify_question: null,
    });
    const r = await routeIntent({ text: '我需要你補充一個新的第三章', context: {}, genJson: fakeGen });
    expect(r.actions[0]?.mode).toBe('insert-chapter');
    expect(r.actions[0]?.params.position).toBe(3);
    expect(r.actions[0]?.params.hint).toBe('我需要你補充一個新的第三章');
  });
});

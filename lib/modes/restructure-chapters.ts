import { z } from 'zod';
import { listChapters, type Chapter } from '@/lib/repos/chapters';
import { geminiGenerateJson, type GenJsonFn } from '@/lib/gemini';
import { getModels } from '@/lib/repos/settings';
import { createProposal, type Proposal } from '@/lib/repos/proposals';
import { matchCardsByName, selectFacts, listNotYetIntroduced, notYetIntroducedLine } from '@/lib/constraints';

// 跨章結構重整（對話框意圖）：老爹原話「第二章到第五章…有重複的、有順序的各種問題…重新整理這幾章的結構」。
// 對一段連續章節（fromNo..toNo）逐章出 chapter-restructure 提案，只動大綱／拍，不碰已入文正文——
// 正文層的問題只在 notes 列出診斷，交人工判斷要不要另外處理正文（跟 insert-chapter 的錨點型提案同一套邏輯）。

const ChapterOutSchema = z
  .object({
    chapterId: z.string().min(1),
    title: z.string().min(1),
    outline_md: z.string(),
    beats: z.array(z.object({ no: z.number().int(), summary: z.string().min(1) }).strict()).min(1),
    reason: z.string().min(1),
  })
  .strict();

const RestructSchema = z
  .object({
    chapters: z.array(ChapterOutSchema),
    notes: z.string(),
  })
  .strict();

const GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    chapters: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          chapterId: { type: 'STRING' },
          title: { type: 'STRING' },
          outline_md: { type: 'STRING' },
          beats: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: { no: { type: 'INTEGER' }, summary: { type: 'STRING' } },
              required: ['no', 'summary'],
            },
          },
          reason: { type: 'STRING' },
        },
        required: ['chapterId', 'title', 'outline_md', 'beats', 'reason'],
      },
    },
    notes: { type: 'STRING' },
  },
  required: ['chapters', 'notes'],
};

export type RestructureOk = { ok: true; proposals: Proposal[]; notes: string };
export type RestructureFail = { ok: false; message: string };

const PROSE_HEAD_CHARS = 800;
const PROSE_TAIL_CHARS = 1200;
const PROSE_BUDGET_CHARS = 8000;

type ProseSegment = { chapter: Chapter; kind: 'tail' | 'head'; text: string; priority: number };

/** 已入文正文節錄（2026-07-14 老爹拍「重生拍必須尊重已入文正文」）：每章取頭 800 字＋尾 1200 字
 * （字數不夠就整段當一塊，不重複切）；範圍章的節錄優先於鄰章，尾段（人物最新動向）優先於頭段——
 * 總預算 8000 字內超支就先砍鄰章的頭，再砍範圍章的頭，尾段盡量保留到最後才砍。 */
function buildProseContext(rangeChapters: Chapter[], neighbourChapters: Chapter[]): string {
  const rangeIds = new Set(rangeChapters.map((c) => c.id));
  const ordered = [...neighbourChapters, ...rangeChapters].sort(
    (a, b) => (a.display_no ?? 0) - (b.display_no ?? 0),
  );

  const segments: ProseSegment[] = [];
  for (const c of ordered) {
    const body = (c.body_md ?? '').trim();
    if (!body) continue;
    const isRange = rangeIds.has(c.id);
    if (body.length <= PROSE_HEAD_CHARS + PROSE_TAIL_CHARS) {
      segments.push({ chapter: c, kind: 'tail', text: body, priority: isRange ? 0 : 1 });
    } else {
      segments.push({ chapter: c, kind: 'tail', text: body.slice(-PROSE_TAIL_CHARS), priority: isRange ? 0 : 1 });
      segments.push({ chapter: c, kind: 'head', text: body.slice(0, PROSE_HEAD_CHARS), priority: isRange ? 2 : 3 });
    }
  }
  if (segments.length === 0) return '';

  const kept = new Set<ProseSegment>();
  let used = 0;
  for (const seg of [...segments].sort((a, b) => a.priority - b.priority)) {
    if (used + seg.text.length > PROSE_BUDGET_CHARS) continue; // 超預算就跳過（尾段因排序在前，最後才輪到被跳過）
    kept.add(seg);
    used += seg.text.length;
  }

  const parts: string[] = [];
  for (const c of ordered) {
    const own = segments.filter((s) => s.chapter.id === c.id && kept.has(s));
    if (own.length === 0) continue;
    const head = own.find((s) => s.kind === 'head');
    const tail = own.find((s) => s.kind === 'tail');
    const lines = [`【第 ${c.display_no} 章】〈${c.title}〉已入文正文節錄：`];
    if (head && tail) {
      lines.push(`開頭：${head.text}`, `……（中略）……`, `結尾（人物最新動向以此為準）：${tail.text}`);
    } else if (tail) {
      lines.push(tail.text);
    }
    parts.push(lines.join('\n'));
  }
  return parts.join('\n\n');
}

export async function generateRestructureProposal(x: {
  projectId: string;
  fromNo: number;
  toNo: number;
  instruction: string;
  genJson?: GenJsonFn;
}): Promise<RestructureOk | RestructureFail> {
  const all = await listChapters(x.projectId);
  const range = all.filter((c) => (c.display_no ?? 0) >= x.fromNo && (c.display_no ?? 0) <= x.toNo);
  if (range.length === 0) return { ok: false, message: `抓不到第 ${x.fromNo} 章到第 ${x.toNo} 章，這個範圍裡沒有章節。` };

  // 緊鄰兩章（範圍前一章／後一章）也一併看正文，供角色最新動向的銜接判斷（不含在 chapters 輸出範圍內）。
  const before = all.filter((c) => (c.display_no ?? 0) < x.fromNo).slice(-1);
  const after = all.filter((c) => (c.display_no ?? 0) > x.toNo).slice(0, 1);

  const cardIds = await matchCardsByName(x.projectId, [...range.map((c) => c.outline_md), x.instruction]);
  const facts = await selectFacts(cardIds, range[0].sort_key);
  const factsBlock = facts.map((f) => `- 【${f.card}】${f.text}`).join('\n') || '（無相關設定卡事實）';
  const notYetLine = notYetIntroducedLine(await listNotYetIntroduced(x.projectId, range[0].sort_key));

  const chaptersBlock = range
    .map((c) =>
      [
        `【第 ${c.display_no} 章】〈${c.title}〉（id=${c.id}，已入文 ${c.body_chars ?? 0} 字）`,
        `大綱：${c.outline_md || '（無）'}`,
        `拍表：\n${(c.beats ?? []).map((b) => `${b.no}. ${b.summary}${b.recap ? `（拍後摘要：${b.recap.slice(0, 150)}）` : ''}`).join('\n') || '（無拍）'}`,
      ].join('\n'),
    )
    .join('\n\n');

  const proseBlock = buildProseContext(range, [...before, ...after]);

  const system = [
    '你是小說編輯。使用者覺得這段連續章節內部有結構問題（重複、順序錯亂、洩題等），要你重新整理——只動大綱與拍表，不改已寫好的正文。',
    '一章一事：同一件劇情只能出現在一章裡，發現重複要合併或刪掉多餘的那份。',
    '順序要通；發現「洩題」（某件事本該留到後面章節才揭曉，卻被前面章節先講掉）要把該拍移回正確的章。',
    '每一章若已有入文字數（已入文 N 字），新的 beats 要跟已寫的正文相容——正文已寫死的順序不要硬改，只調整還沒入文的部分。',
    '已入文正文是既成事實，新拍不得與之矛盾：人物的最新動向（去向、生死、立場、關係）一律以正文（尤其結尾段）為準——',
    '在正文裡已經離開／死亡／立場已變的人物，新拍不可以當作他還在原處、還活著、或立場未變地寫進去。',
    '只在 chapters 陣列輸出「真的有變更」的章節；沒問題的章節不要放進去。chapterId 用我給的 id 原樣帶回，不要自己編。',
    'reason 一句話講這一章為什麼要改。',
    'notes 是整體診斷：先講這段範圍的結構問題出在哪，再列出「正文本身」有問題但這次提案動不到的地方（這次只動大綱／拍，不動正文），給人工參考要不要另外處理正文。',
    notYetLine,
    '只輸出合規 JSON，不要輸出解說或 markdown。',
  ].filter(Boolean).join('\n');
  const user = [
    `本段章節（第 ${x.fromNo} 章到第 ${x.toNo} 章）：\n\n${chaptersBlock}`,
    proseBlock ? `已入文正文（既成事實，新拍不得與之矛盾；人物的最新動向以正文為準）：\n\n${proseBlock}` : '',
    `相關設定卡事實：\n${factsBlock}`,
    `使用者要求：${x.instruction}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const gen = x.genJson ?? geminiGenerateJson;
  const model = (await getModels()).main;
  const raw = await gen({ system, user, model, schema: GEMINI_SCHEMA, temperature: 0.4 });
  const parsed = RestructSchema.parse(raw); // 嚴格驗；壞形狀直接拋，route 端接住回錯誤

  const byId = new Map<string, Chapter>(range.map((c) => [c.id, c]));
  const proposals: Proposal[] = [];
  for (const out of parsed.chapters) {
    const ch = byId.get(out.chapterId);
    if (!ch) continue; // 模型編了範圍外／不存在的 id，跳過不硬套
    const proposal = await createProposal({
      projectId: x.projectId,
      kind: 'chapter-restructure',
      targetId: ch.id,
      payload: { title: out.title, outline_md: out.outline_md, beats: out.beats, reason: out.reason, baseVersion: ch.version },
    });
    proposals.push(proposal);
  }

  return { ok: true, proposals, notes: parsed.notes };
}

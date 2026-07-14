import { z } from 'zod';
import { listChapters, type Chapter } from '@/lib/repos/chapters';
import { geminiGenerateJson, type GenJsonFn } from '@/lib/gemini';
import { getModels } from '@/lib/repos/settings';
import { createProposal, type Proposal } from '@/lib/repos/proposals';
import { matchCardsByName, selectFacts, listNotYetIntroduced, notYetIntroducedLine } from '@/lib/constraints';

// 插章（對話框意圖，§6.3 擴充）：在既有章節之間新生一整章——不同於 split-chapter（拆現有一章）。
// 錨點解析（position/afterTitle → afterChapterId）在這裡做一次；applier（proposals.ts）才是真正插入者。

const GenSchema = z
  .object({
    title: z.string().min(1),
    outline_md: z.string(),
    beats: z.array(z.object({ no: z.number().int(), summary: z.string().min(1) }).strict()).min(1),
  })
  .strict();

const GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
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
  },
  required: ['title', 'outline_md', 'beats'],
};

export type InsertChapterOk = { ok: true; proposal: Proposal };
export type InsertChapterFail = { ok: false; message: string };

type Anchor = { afterChapterId: string | null; targetId: string; before: Chapter | null; after: Chapter | null };

/** 錨點解析：position＝新章插入後應占的顯示章號（1＝全書最前）；afterTitle＝插在該標題章之後。
 * 兩者都沒給、章號超界、標題找不到、或書裡還沒有任何章 → 解不出來，回 null 讓呼叫端反問，不硬猜。 */
function resolveAnchor(chapters: Chapter[], position: number | undefined, afterTitle: string | undefined): Anchor | null {
  if (chapters.length === 0) return null; // 插章＝在既有章節間補，空書沒有錨點可插

  if (position !== undefined) {
    if (position === 1) {
      const after = chapters[0];
      return { afterChapterId: null, targetId: after.id, before: null, after };
    }
    const before = chapters.find((c) => c.display_no === position - 1);
    if (!before) return null;
    const after = chapters.find((c) => c.display_no === position) ?? null;
    return { afterChapterId: before.id, targetId: before.id, before, after };
  }

  if (afterTitle) {
    const idx = chapters.findIndex((c) => c.title === afterTitle || c.title.includes(afterTitle));
    if (idx < 0) return null;
    const before = chapters[idx];
    const after = chapters[idx + 1] ?? null;
    return { afterChapterId: before.id, targetId: before.id, before, after };
  }

  return null;
}

const CANNOT_RESOLVE = '抓不到要插在哪兩章之間，能講清楚一點嗎？（例如：插在第幾章之後，或講兩章的標題）';

export async function generateInsertChapterProposal(x: {
  projectId: string;
  position?: number;
  afterTitle?: string;
  hint: string;
  genJson?: GenJsonFn;
}): Promise<InsertChapterOk | InsertChapterFail> {
  const chapters = await listChapters(x.projectId);
  const anchor = resolveAnchor(chapters, x.position, x.afterTitle);
  if (!anchor) return { ok: false, message: CANNOT_RESOLVE };
  const { before, after } = anchor;

  const curSortKey = before?.sort_key ?? after?.sort_key ?? '0';
  const cardIds = await matchCardsByName(x.projectId, [before?.outline_md, after?.outline_md, x.hint]);
  const facts = await selectFacts(cardIds, curSortKey);
  const factsBlock = facts.map((f) => `- 【${f.card}】${f.text}`).join('\n') || '（無相關設定卡事實）';
  const notYetLine = notYetIntroducedLine(await listNotYetIntroduced(x.projectId, curSortKey));

  const system = [
    `你是小說編輯。要在兩章之間新插一整章，只輸出合規 JSON，不要輸出解說或 markdown。`,
    `outline_md 要銜接前一章的結尾與後一章的開頭，把使用者指出的斷裂/缺口補上；beats 給 3～5 拍，no 從 1 開始。`,
    `title 另外取，不可與前後章重複。`,
    notYetLine,
  ].filter(Boolean).join('\n');
  const user = [
    before ? `前一章〈${before.title}〉大綱：${before.outline_md || '（無）'}` : '（插在全書最前，沒有前一章）',
    after ? `後一章〈${after.title}〉大綱：${after.outline_md || '（無）'}` : '（插在全書最後，沒有後一章）',
    `相關設定卡事實：\n${factsBlock}`,
    `使用者要求：${x.hint}`,
  ].join('\n\n');

  const gen = x.genJson ?? geminiGenerateJson;
  const model = (await getModels()).main;
  const raw = await gen({ system, user, model, schema: GEMINI_SCHEMA, temperature: 0.4 });
  const parsed = GenSchema.parse(raw); // 嚴格驗；壞形狀直接拋，route 端接住回錯誤

  const proposal = await createProposal({
    projectId: x.projectId,
    kind: 'chapter-insert',
    targetId: anchor.targetId,
    payload: { afterChapterId: anchor.afterChapterId, title: parsed.title, outline_md: parsed.outline_md, beats: parsed.beats },
  });
  return { ok: true, proposal };
}

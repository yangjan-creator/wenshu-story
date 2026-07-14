import { z } from 'zod';
import { getModels } from '@/lib/repos/settings';
import { geminiGenerateJson, type GenJsonFn } from '@/lib/gemini';
import { setBeatRecap, type Chapter } from '@/lib/repos/chapters';

// 拍後摘要（2026-07-14 老爹拍：每一拍寫完要有比拍摘要豐富的補充摘要，供上下文使用）。
// text-append 提案（帶 payload.beat_no）被接受、正文真的落地後，讀「這一拍新入文的段落」寫
// 3～5 句拍後摘要（人物動向/狀態變化/伏筆點優先），寫回 chapters.beats[beat_no].recap——
// 衍生資料，不走 patchChapter（不推版本、不撤銷大綱確認，見 setBeatRecap）。

const RecapSchema = z.object({ recap: z.string().min(1) }).strict();

const GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: { recap: { type: 'STRING' } },
  required: ['recap'],
};

export type BeatRecapResult = { recap: string | null };

/** 供路由端測試注入用的模組級 hook（同 lib/extract-cards.ts 先例）：fire-and-forget 呼叫拿不到
 * 參數位，測試可以 __setTestGen 換假模型、__lastRun 等最近一次呼叫跑完。 */
let testGen: GenJsonFn | undefined;
export function __setTestGen(fn?: GenJsonFn): void { testGen = fn; }
let lastRun: Promise<BeatRecapResult> | undefined;
export function __lastRun(): Promise<BeatRecapResult> | undefined { return lastRun; }

export async function runBeatRecap(x: {
  chapter: Chapter; beatNo: number; newText: string; gen?: GenJsonFn;
}): Promise<BeatRecapResult> {
  const beat = (x.chapter.beats ?? []).find((b) => b.no === x.beatNo);
  const system = [
    '你是小說編輯。讀一段小說「某一拍」剛入文的正文，寫一段 3～5 句的「拍後摘要」——',
    '比原本的拍摘要更豐富，優先記錄：人物動向（去向、行動）、狀態變化（生死/立場/關係/能力）、埋下的伏筆點。',
    '只描述這段正文實際發生的事，不要臆測、不要提前寫出之後拍才會發生的內容。只輸出合規 JSON，不要輸出解說或 markdown。',
  ].join('\n');
  const user = [
    `本拍原摘要：${beat?.summary ?? '（無）'}`,
    `本拍新入文正文：\n${x.newText}`,
  ].join('\n\n');

  const gen = x.gen ?? testGen ?? geminiGenerateJson;
  const models = await getModels();
  const raw = await gen({ system, user, model: models.checker, schema: GEMINI_SCHEMA });
  const parsed = RecapSchema.safeParse(raw);
  if (!parsed.success) return { recap: null }; // 幻覺格式不採信，不炸

  const recap = parsed.data.recap.trim();
  if (!recap) return { recap: null };
  await setBeatRecap(x.chapter.id, x.beatNo, recap);
  return { recap };
}

/** 接受路由用的 fire-and-forget 入口：不 await、失敗只記 log，不拖 accept 的回應延遲。 */
export function fireBeatRecap(x: { chapter: Chapter; beatNo: number; newText: string }): void {
  const run = runBeatRecap(x).catch((e) => {
    console.error('[beat-recap] 摘要失敗（不擋 accept）：', String(e?.message ?? e));
    return { recap: null };
  });
  lastRun = run;
}

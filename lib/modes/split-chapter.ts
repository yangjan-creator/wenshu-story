import { z } from 'zod';
import { getChapter, listChapters } from '@/lib/repos/chapters';
import { geminiGenerateJson, type GenJsonFn } from '@/lib/gemini';
import { getModels } from '@/lib/repos/settings';
import { createProposal, type Proposal } from '@/lib/repos/proposals';

// §8.1（精簡到綱要層）：一章拆兩章。model 依內容把原拍重分配進 a/b（不重編號，沿用原 no
// 讓 applier 用 after_no 對得上），另給 new_plot_points 補新拍；applier 才是最終編號者（見 lib/repos/proposals.ts）。

const HalfSchema = z
  .object({
    title: z.string().min(1),
    outline: z.string(),
    beats: z.array(z.object({ no: z.number().int(), summary: z.string().min(1) }).strict()),
  })
  .strict();

const SplitSchema = z
  .object({
    chapter_a: HalfSchema,
    chapter_b: HalfSchema,
    new_plot_points: z.array(
      z.object({ into: z.enum(['a', 'b']), after_no: z.number().int(), summary: z.string().min(1) }).strict(),
    ),
    seam_note: z.string(),
  })
  .strict();

const HALF_GEMINI = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    outline: { type: 'STRING' },
    beats: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { no: { type: 'INTEGER' }, summary: { type: 'STRING' } },
        required: ['no', 'summary'],
      },
    },
  },
  required: ['title', 'outline', 'beats'],
};

const GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    chapter_a: HALF_GEMINI,
    chapter_b: HALF_GEMINI,
    new_plot_points: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          into: { type: 'STRING', enum: ['a', 'b'] },
          after_no: { type: 'INTEGER' },
          summary: { type: 'STRING' },
        },
        required: ['into', 'after_no', 'summary'],
      },
    },
    seam_note: { type: 'STRING' },
  },
  required: ['chapter_a', 'chapter_b', 'new_plot_points', 'seam_note'],
};

export async function generateSplitProposal(x: {
  chapterId: string;
  instruction: string;
  genJson?: GenJsonFn;
}): Promise<Proposal> {
  const ch = await getChapter(x.chapterId);
  if (!ch) throw new Error('chapter_not_found');

  const all = await listChapters(ch.project_id);
  const idx = all.findIndex((c) => c.id === ch.id);
  const prev = idx > 0 ? all[idx - 1] : null;
  const next = idx >= 0 && idx < all.length - 1 ? all[idx + 1] : null;
  const beats = ch.beats ?? [];

  const system = [
    `你是小說編輯。把一章拆成兩章，只輸出合規 JSON，不要輸出解說或 markdown。`,
    `chapter_a / chapter_b 的 beats 是把本章原本 ${beats.length} 拍依內容重分配——每一拍恰好分到其中一邊一次（不重複、不遺漏），拍的 no 沿用原本的編號（不要重編）。`,
    `new_plot_points 是額外要新增、原本沒有的拍：into 標要進 a 還是 b，after_no 是插在「原拍編號」之後（不是新章重編後的位置）。`,
    `除非使用者指令另有要求，chapter_a 承接原章前半段、chapter_b 承接後半段；chapter_b 是新插入的章，標題要另外取。`,
    `seam_note 一句話講清楚兩章怎麼分家。`,
  ].join('\n');

  const user = [
    `本章標題：${ch.title}`,
    `本章大綱：${ch.outline_md || '（無）'}`,
    `本章拍表：\n${beats.map((b) => `${b.no}. ${b.summary}`).join('\n') || '（無拍）'}`,
    prev ? `上一章〈${prev.title}〉大綱：${prev.outline_md?.slice(0, 200) || '（無）'}` : '（本章是全書第一章）',
    next ? `下一章〈${next.title}〉大綱：${next.outline_md?.slice(0, 200) || '（無）'}` : '（本章是全書最後一章）',
    `使用者指令：${x.instruction}`,
  ].join('\n\n');

  const gen = x.genJson ?? geminiGenerateJson;
  const model = (await getModels()).main;
  const raw = await gen({ system, user, model, schema: GEMINI_SCHEMA, temperature: 0.4 });
  const parsed = SplitSchema.parse(raw); // 嚴格驗；壞形狀直接拋，route 端接住回錯誤

  return createProposal({
    projectId: ch.project_id,
    kind: 'chapter-split',
    targetId: ch.id,
    payload: { ...parsed, base_version: ch.version },
  });
}

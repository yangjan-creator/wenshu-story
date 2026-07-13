import { z } from 'zod';
import { searchProject } from '@/lib/rag';
import { geminiGenerateJson, type GenJsonFn, type Embedder } from '@/lib/gemini';
import { getModels } from '@/lib/repos/settings';

// ask 模式：純答詢附出處——只准從檢索片段作答，不准放飛（§6.3.1 JSON 模式）。

const AskSchema = z
  .object({
    answer: z.string(),
    sources: z.array(z.object({ quote: z.string() }).strict()),
  })
  .strict();

const GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    answer: { type: 'STRING' },
    sources: {
      type: 'ARRAY',
      items: { type: 'OBJECT', properties: { quote: { type: 'STRING' } }, required: ['quote'] },
    },
  },
  required: ['answer', 'sources'],
};

export async function answerQuestion(x: {
  projectId: string;
  question: string;
  genJson?: GenJsonFn;
  embedder?: Embedder;
}): Promise<{ answer: string; sources: { text: string }[] }> {
  const hits = await searchProject(x.projectId, { q: x.question, embedder: x.embedder });
  if (hits.length === 0) return { answer: '設定庫裡查不到相關內容', sources: [] };

  const top = hits.slice(0, 8);
  const system = [
    `你是小說設定庫的問答助手。只根據下面提供的片段作答，不可自行發揮或引入片段外的內容。`,
    `片段不足以回答就在 answer 裡明講「設定庫裡的資料不足以回答」，不要瞎猜。`,
    `sources 裡逐條放你在 answer 裡實際引用過的片段——quote 必須是片段原文的逐字子字串，不可意譯改寫。`,
  ].join('\n');
  const user = [`問題：${x.question}`, `片段：`, ...top.map((h, i) => `[${i + 1}] ${h.text}`)].join('\n');

  const gen = x.genJson ?? geminiGenerateJson;
  const model = (await getModels()).main;
  const raw = await gen({ system, user, model, schema: GEMINI_SCHEMA, temperature: 0.2 });
  const parsed = AskSchema.parse(raw);

  // 引用查核（R16 精神）：quote 不是任何片段的子字串就丟棄，不採信模型自報的出處
  const sources = parsed.sources
    .filter((s) => top.some((h) => h.text.includes(s.quote)))
    .map((s) => ({ text: s.quote }));

  return { answer: parsed.answer, sources };
}

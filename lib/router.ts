import { z } from 'zod';
import { geminiGenerateJson, type GenJsonFn } from '@/lib/gemini';
import { getModels } from '@/lib/repos/settings';

// §6.3.2 兩段式路由（Lite 模型）：一句話 → 動作清單（可複合）；看不懂就反問，不亂做。
// responseSchema 在 API 層強制、這裡 zod 再驗一次（雙保險，沿 lib/gemini.ts 慣例）。

export type RouterAction = { mode: string; params: any };
export type RouterResult = { actions: RouterAction[]; confidence: number; clarify_question: string | null };

const ActionSchema = z
  .object({
    mode: z.enum(['draft-beat', 'revise-span', 'split-chapter', 'ask']),
    params: z
      .object({
        beatNo: z.number().int().optional(),
        span: z.string().optional(),
        instruction: z.string().optional(),
        question: z.string().optional(),
      })
      .strict(),
  })
  .strict();

const RouterSchema = z
  .object({
    actions: z.array(ActionSchema),
    confidence: z.number().min(0).max(1),
    clarify_question: z.string().nullable(),
  })
  .strict();

// Gemini responseSchema：OpenAPI 子集（大寫 type、nullable 標記，見 lib/gemini.ts geminiGenerateJson）。
const GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    actions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          mode: { type: 'STRING', enum: ['draft-beat', 'revise-span', 'split-chapter', 'ask'] },
          params: {
            type: 'OBJECT',
            properties: {
              beatNo: { type: 'INTEGER', nullable: true },
              span: { type: 'STRING', nullable: true },
              instruction: { type: 'STRING', nullable: true },
              question: { type: 'STRING', nullable: true },
            },
          },
        },
        required: ['mode', 'params'],
      },
    },
    confidence: { type: 'NUMBER' },
    clarify_question: { type: 'STRING', nullable: true },
  },
  required: ['actions', 'confidence', 'clarify_question'],
};

const SYSTEM_PROMPT = `你是小說寫作工具的對話派工路由器。使用者在對話框打一句話，你要判斷該呼叫哪個模式、給什麼參數，只輸出合規 JSON，不要輸出任何 JSON 以外的文字。

可用模式：
- draft-beat {beatNo:number}：生成指定拍的正文。例：「幫我寫第2拍」「生成這拍」
- revise-span {span:string, instruction:string}：只有使用者「引用了正文裡的原句」要求改寫時才用這個模式；沒引用原句就不要猜。
- split-chapter {instruction:string}：這章要拆成兩章。例：「這章太薄弱，編成兩章」「拆成兩章」「多生幾個劇情點」
- ask {question:string}：問設定/世界觀/人物關係。例：「衍金的規則是什麼」「赤瑤跟明霄什麼關係」

規則：
1. 一句話可以同時觸發多個動作（actions 陣列複合）；但「拆章」加「順便多生劇情點/擴寫」算同一件事，併成一個 split-chapter 動作，instruction 裡把兩件事都帶到，不要拆成兩個 action。
2. 看不懂使用者要什麼、或無法對應到上面任何模式 → actions 給空陣列，clarify_question 給一句繁體中文反問；不准硬猜亂做。
3. confidence 給 0～1，越有把握越接近 1；低於 0.7 一定要給 clarify_question（不可以 confidence 低又不反問）。
4. 看得懂就不要反問；clarify_question 沒有疑問時給 null。`;

const SAFE_FALLBACK: RouterResult = { actions: [], confidence: 0, clarify_question: '我沒聽懂，能換個說法嗎？' };

export async function routeIntent(x: {
  text: string;
  context: { chapterId?: string; chapterTitle?: string; beatCount?: number; workspace?: string };
  genJson?: GenJsonFn;
}): Promise<RouterResult> {
  const gen = x.genJson ?? geminiGenerateJson;
  const model = (await getModels()).lite;
  const contextLine = `目前情境：${
    x.context.chapterTitle ? `正在「${x.context.chapterTitle}」章（共 ${x.context.beatCount ?? 0} 拍）` : '未選定章節'
  }`;
  const user = `${contextLine}\n\n使用者說：「${x.text}」`;

  let note = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const system = note
      ? `${SYSTEM_PROMPT}\n\n（上一次輸出格式不合，錯誤：${note}——請修正後只輸出合規 JSON）`
      : SYSTEM_PROMPT;
    try {
      const raw = await gen({ system, user, model, schema: GEMINI_SCHEMA, temperature: 0.1 });
      const parsed = RouterSchema.safeParse(raw);
      if (parsed.success) return parsed.data;
      note = JSON.stringify(parsed.error.issues).slice(0, 200);
    } catch (e: any) {
      note = String(e?.message ?? e).slice(0, 200);
    }
  }
  return SAFE_FALLBACK; // 兩次都失敗 → 安全反問，不亂做
}

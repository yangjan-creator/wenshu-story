import { z } from 'zod';
import { geminiGenerateJson, type GenJsonFn } from '@/lib/gemini';
import { getModels } from '@/lib/repos/settings';

// §6.3.2 兩段式路由（Lite 模型）：一句話 → 動作清單（可複合）；看不懂就反問，不亂做。
// responseSchema 在 API 層強制、這裡 zod 再驗一次（雙保險，沿 lib/gemini.ts 慣例）。

export type RouterAction = { mode: string; params: any };
export type RouterResult = { actions: RouterAction[]; confidence: number; clarify_question: string | null };

const ActionSchema = z
  .object({
    mode: z.enum(['draft-beat', 'revise-span', 'split-chapter', 'insert-chapter', 'restructure-chapters', 'ask']),
    params: z
      .object({
        beatNo: z.number().int().optional(),
        span: z.string().optional(),
        instruction: z.string().optional(),
        question: z.string().optional(),
        position: z.number().int().optional(),
        afterTitle: z.string().optional(),
        hint: z.string().optional(),
        fromNo: z.number().int().optional(),
        toNo: z.number().int().optional(),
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
          mode: {
            type: 'STRING',
            enum: ['draft-beat', 'revise-span', 'split-chapter', 'insert-chapter', 'restructure-chapters', 'ask'],
          },
          params: {
            type: 'OBJECT',
            properties: {
              beatNo: { type: 'INTEGER', nullable: true },
              span: { type: 'STRING', nullable: true },
              instruction: { type: 'STRING', nullable: true },
              question: { type: 'STRING', nullable: true },
              position: { type: 'INTEGER', nullable: true },
              afterTitle: { type: 'STRING', nullable: true },
              hint: { type: 'STRING', nullable: true },
              fromNo: { type: 'INTEGER', nullable: true },
              toNo: { type: 'INTEGER', nullable: true },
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
- split-chapter {instruction:string}：這章要拆成兩章（一章拆兩章，總章數變多但內容不變）。例：「這章太薄弱，編成兩章」「拆成兩章」「多生幾個劇情點」
- insert-chapter {position?:number, afterTitle?:string, hint:string}：在既有章節之間「新增一整章」（不是拆現有章，是憑空補一章）。position＝新章插入後應占的顯示章號（例如要插在第2章與第3章之間，新章之後會變成第3章，position=3）；沒有明確數字但講了兩章之間、或講了章名當錨點時可用 afterTitle＝插在哪一章的標題之後；hint＝新章要銜接/補充什麼內容，一定要給。例：「第二章和第三章中間感覺劇情有斷裂」→ position=3（原第三章順移到第四章），hint 講清楚要銜接第二章結尾與第三章開頭的斷裂；「我需要你補充一個新的第三章」→ position=3，hint 講清楚新章要補什麼。
- restructure-chapters {fromNo:number, toNo:number, instruction:string}：整理「一段已存在的連續章節」內部的結構問題（例如這幾章內容重複、順序亂、劇情先後講反了）——不是新增章節（insert-chapter）、不是把一章拆成兩章（split-chapter）、也不是改寫某段原文（revise-span）。fromNo/toNo＝顯示章號範圍（含頭尾）；instruction 講清楚使用者具體抱怨什麼問題。範圍最多 8 章，講的範圍太大就無法一次處理。例：「第二章到第五章，我覺得有重複的、有順序的各種問題，我希望你重新整理這幾章的結構」→ fromNo=2, toNo=5, instruction 講清楚「有重複、順序亂，需要重新整理」。
- ask {question:string}：問設定/世界觀/人物關係。例：「衍金的規則是什麼」「赤瑤跟明霄什麼關係」

規則：
1. 一句話可以同時觸發多個動作（actions 陣列複合）；但「拆章」加「順便多生劇情點/擴寫」算同一件事，併成一個 split-chapter 動作，instruction 裡把兩件事都帶到，不要拆成兩個 action。
2. 「兩章中間有斷裂/缺一段/銜接不上」「補一章/加一章/新增一章」都是 insert-chapter，不是 split-chapter——split-chapter 是把現有一章的內容拆開，insert-chapter 是新生一整章補進去。
3. 「這幾章重複/順序亂/劇情講反了」「重新整理第 N 章到第 M 章的結構」是 restructure-chapters，不是 split-chapter（split-chapter 只動一章拆成兩章）、也不是 insert-chapter（沒有要新增章節）。
4. 看不懂使用者要什麼、或無法對應到上面任何模式 → actions 給空陣列，clarify_question 給一句繁體中文反問；不准硬猜亂做。
5. confidence 給 0～1，越有把握越接近 1；低於 0.7 一定要給 clarify_question（不可以 confidence 低又不反問）。
6. 看得懂就不要反問；clarify_question 沒有疑問時給 null。`;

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
      // 2026-07-13 prod 實測：真模型把沒用到的 nullable 欄回成 null（{"position":3,"span":null}），
      // .optional() 只收 undefined 不收 null → 路由明明判對卻整包被打回「沒聽懂」。收到 null 一律當沒給。
      if (Array.isArray(raw?.actions))
        for (const a of raw.actions)
          if (a?.params) for (const k of Object.keys(a.params)) if (a.params[k] === null) delete a.params[k];
      const parsed = RouterSchema.safeParse(raw);
      if (parsed.success) {
        // insert-chapter 的 hint 模型常省略——兜底用使用者原句，別為缺欄位放棄正確路由
        for (const a of parsed.data.actions)
          if (a.mode === 'insert-chapter' && !a.params.hint) a.params.hint = x.text;
        // restructure-chapters：fromNo/toNo 是範圍錨點，猜不得——缺一個就整包退回反問，不像 hint 那樣兜底硬做
        for (const a of parsed.data.actions) {
          if (a.mode !== 'restructure-chapters') continue;
          const { fromNo, toNo } = a.params;
          if (fromNo === undefined || toNo === undefined || toNo < fromNo) {
            return { actions: [], confidence: 0, clarify_question: '抓不到要整理第幾章到第幾章，能講清楚範圍嗎？' };
          }
          if (toNo - fromNo + 1 > 8) {
            return { actions: [], confidence: 0, clarify_question: '這段範圍太大，一次最多整理 8 章，請縮小範圍再試一次。' };
          }
        }
        return parsed.data;
      }
      note = JSON.stringify(parsed.error.issues).slice(0, 200);
    } catch (e: any) {
      note = String(e?.message ?? e).slice(0, 200);
    }
  }
  return SAFE_FALLBACK; // 兩次都失敗 → 安全反問，不亂做
}

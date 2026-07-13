// Gemini REST 客戶端（沿 learning-hub 範式：fetch + key/model 走 env）。
// 模型選擇讀取順序：settings 表（後台選）→ env（§6.3.3）——generate 在 Plan 05 接。

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

function key(): string {
  const k = process.env.GEMINI_API_KEY;
  if (!k) throw new Error('GEMINI_API_KEY not set');
  return k;
}

export type Embedder = (texts: string[]) => Promise<number[][]>;
export type GenFn = (x: {
  system: string; user: string; model: string; temperature?: number;
}) => Promise<{ text: string; promptTokens?: number; outputTokens?: number }>;

export type GenJsonFn = (x: {
  system: string; user: string; model: string; schema: any; temperature?: number;
}) => Promise<any>;

/** JSON 生成（§6.3.1）：responseSchema 在 API 層強制、呼叫端 zod 再驗（雙保險）。 */
export const geminiGenerateJson: GenJsonFn = async ({ system, user, model, schema, temperature = 0.2 }) => {
  const r = await fetch(`${BASE}/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key() },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature, responseMimeType: 'application/json', responseSchema: schema },
    }),
  });
  const j = await r.json();
  const text = j?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('') ?? '';
  if (!text) throw new Error('genJson failed: ' + JSON.stringify(j).slice(0, 300));
  return JSON.parse(text);
};

/** 文字生成（§20.6 純文字模式）。 */
export const geminiGenerate: GenFn = async ({ system, user, model, temperature = 0.8 }) => {
  const r = await fetch(`${BASE}/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key() },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature },
    }),
  });
  const j = await r.json();
  const text = j?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('') ?? '';
  if (!text) throw new Error('generate failed: ' + JSON.stringify(j).slice(0, 300)); // R16 不吞
  return { text, promptTokens: j?.usageMetadata?.promptTokenCount, outputTokens: j?.usageMetadata?.candidatesTokenCount };
};

/** SSE 事件切割（純函式，獨立可測）：輸入累積 buffer，把完整的 "data: ...\n\n" 事件切出逐個
 * 呼叫 emit（payload 為 "data:" 後的原始字串，未 JSON.parse）；回傳尚未湊齊一個事件的剩餘 buffer，
 * 供呼叫端接下一個 chunk 時續接（處理 JSON 被腰斬在兩個 chunk 之間的情況）。 */
export function parseSseChunk(buffer: string, emit: (payload: string) => void): string {
  // 真實 Gemini alt=sse 用 CRLF（\r\n\r\n）分隔事件——只切 \n\n 會整串卡在 buffer 吐 empty text（2026-07-12 prod 實測）
  const events = buffer.replace(/\r\n/g, '\n').split('\n\n');
  const rest = events.pop() ?? '';
  for (const evt of events) {
    for (const line of evt.split('\n')) {
      const t = line.trim();
      if (t.startsWith('data:')) emit(t.slice(5).trim());
    }
  }
  return rest;
}

export type GenStreamFn = (x: {
  system: string; user: string; model: string; temperature?: number;
  onDelta?: (chunk: string) => void;
}) => Promise<{ text: string; promptTokens?: number; outputTokens?: number }>;

/** 串流文字生成（Plan 09 A：writer 頁「生成此拍」即時看字）：REST streamGenerateContent?alt=sse，
 * 逐 chunk 呼叫 onDelta，全部收完才回傳整段文字＋token 用量（供落 proposal / gen_calls 用）。 */
export const geminiGenerateStream: GenStreamFn = async ({ system, user, model, temperature = 0.8, onDelta }) => {
  const r = await fetch(`${BASE}/models/${model}:streamGenerateContent?alt=sse`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key() },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature },
    }),
  });
  if (!r.ok) throw new Error(`generateStream failed: HTTP ${r.status} ` + (await r.text()).slice(0, 300)); // R16 不吞真錯誤
  if (!r.body) throw new Error('generateStream failed: no response body');
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let promptTokens: number | undefined;
  let outputTokens: number | undefined;
  const onPayload = (payload: string) => {
    if (!payload) return;
    const j = JSON.parse(payload);
    const delta = j?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? '').join('') ?? '';
    if (delta) { text += delta; onDelta?.(delta); }
    if (j?.usageMetadata) {
      promptTokens = j.usageMetadata.promptTokenCount;
      outputTokens = j.usageMetadata.candidatesTokenCount;
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer = parseSseChunk(buffer + decoder.decode(value, { stream: true }), onPayload);
  }
  // 最後一個事件常無結尾空行，殘留 buffer 也要沖洗
  parseSseChunk(buffer + '\n\n', onPayload);
  if (!text) throw new Error('generateStream failed: empty text'); // R16 不吞，同 geminiGenerate
  return { text, promptTokens, outputTokens };
};

/** 批次 embedding（≤100/批），768 維（R-3；schema chunks.embedding vector(768)）。 */
export const geminiEmbed: Embedder = async (texts) => {
  const model = process.env.EMBED_MODEL || 'gemini-embedding-001';
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 50) {
    const batch = texts.slice(i, i + 50);
    // 金鑰走 header 不走 query string（防各層 log 洩漏；2026-07-12 安全審修）
    const r = await fetch(`${BASE}/models/${model}:batchEmbedContents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key() },
      body: JSON.stringify({
        requests: batch.map((t) => ({
          model: `models/${model}`,
          content: { parts: [{ text: t }] },
          outputDimensionality: 768,
        })),
      }),
    });
    const j = await r.json();
    if (!j.embeddings) throw new Error('embed failed: ' + JSON.stringify(j).slice(0, 200)); // 錯誤明示不吞（R16）
    out.push(...j.embeddings.map((e: any) => e.values as number[]));
  }
  return out;
};

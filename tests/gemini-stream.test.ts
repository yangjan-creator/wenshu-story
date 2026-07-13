import { describe, it, expect, vi, afterEach } from 'vitest';
import { parseSseChunk, geminiGenerateStream } from '@/lib/gemini';

// Plan 09 A：SSE 解析為純函式，獨立測；geminiGenerateStream 用假 fetch 驗完整組裝（不打真 API）。

describe('parseSseChunk：純函式切事件', () => {
  it('一次拿到多行完整事件 → 逐個 emit，回傳空 leftover', () => {
    const buffer = 'data: {"a":1}\n\ndata: {"a":2}\n\n';
    const seen: string[] = [];
    const rest = parseSseChunk(buffer, (p) => seen.push(p));
    expect(seen).toEqual(['{"a":1}', '{"a":2}']);
    expect(rest).toBe('');
  });

  it('事件內有多行 data:（同一事件多個 data 行）都會 emit', () => {
    const buffer = 'data: {"a":1}\ndata: {"a":2}\n\n';
    const seen: string[] = [];
    const rest = parseSseChunk(buffer, (p) => seen.push(p));
    expect(seen).toEqual(['{"a":1}', '{"a":2}']);
    expect(rest).toBe('');
  });

  it('JSON 被腰斬在兩個 chunk 之間 → 第一次不 emit、留 leftover；接上第二個 chunk 才 emit', () => {
    const seen: string[] = [];
    const rest1 = parseSseChunk('data: {"text":"hel', (p) => seen.push(p));
    expect(seen).toEqual([]);
    expect(rest1).toBe('data: {"text":"hel');
    const rest2 = parseSseChunk(rest1 + 'lo"}\n\n', (p) => seen.push(p));
    expect(seen).toEqual(['{"text":"hello"}']);
    expect(rest2).toBe('');
  });

  it('空 buffer 不 emit', () => {
    const seen: string[] = [];
    const rest = parseSseChunk('', (p) => seen.push(p));
    expect(seen).toEqual([]);
    expect(rest).toBe('');
  });
});

describe('geminiGenerateStream：假 fetch 組裝完整流程', () => {
  const origFetch = global.fetch;
  afterEach(() => { global.fetch = origFetch; vi.unstubAllGlobals(); });

  function fakeStream(rawChunks: string[]): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    let i = 0;
    return new ReadableStream({
      pull(controller) {
        if (i < rawChunks.length) controller.enqueue(encoder.encode(rawChunks[i++]));
        else controller.close();
      },
    });
  }

  it('逐 chunk 呼叫 onDelta、JSON 跨 chunk 腰斬也組得回來、回傳整段文字＋token 用量', async () => {
    process.env.GEMINI_API_KEY = 'test-key';
    // 故意把第二個事件的 JSON 切成兩半分兩個 fetch chunk 送出，驗跨 chunk 組裝
    const chunks = [
      'data: {"candidates":[{"content":{"parts":[{"text":"你好"}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"，世',
      '界"}]}}],"usageMetadata":{"promptTokenCount":12,"candidatesTokenCount":6}}\n\n',
    ];
    global.fetch = vi.fn(async () => ({ ok: true, body: fakeStream(chunks) })) as any;

    const deltas: string[] = [];
    const out = await geminiGenerateStream({
      system: 'sys', user: 'usr', model: 'gemini-3.5-flash',
      onDelta: (d) => deltas.push(d),
    });

    expect(deltas).toEqual(['你好', '，世界']);
    expect(out.text).toBe('你好，世界');
    expect(out.promptTokens).toBe(12);
    expect(out.outputTokens).toBe(6);
  });

  it('全程沒收到任何文字 → 丟錯（R16 不吞）', async () => {
    process.env.GEMINI_API_KEY = 'test-key';
    global.fetch = vi.fn(async () => ({ ok: true, body: fakeStream(['data: {"candidates":[]}\n\n']) })) as any;
    await expect(geminiGenerateStream({ system: 's', user: 'u', model: 'gemini-3.5-flash' })).rejects.toThrow();
  });
});

describe('真實 Gemini SSE 格式（2026-07-12 prod 實測修正）', () => {
  it('CRLF（\\r\\n\\r\\n）分隔的事件也切得出來', () => {
    const got: string[] = [];
    const rest = parseSseChunk('data: {"a":1}\r\n\r\ndata: {"b":2}\r\n\r\n', (p) => got.push(p));
    expect(got).toEqual(['{"a":1}', '{"b":2}']);
    expect(rest).toBe('');
  });

  it('最後一個事件無結尾空行 → 收流後補 \\n\\n 沖洗也能吐出', () => {
    const got: string[] = [];
    const rest = parseSseChunk('data: {"tail":true}', (p) => got.push(p));
    expect(got).toEqual([]); // 未湊齊事件，先留 buffer
    parseSseChunk(rest + '\n\n', (p) => got.push(p));
    expect(got).toEqual(['{"tail":true}']);
  });
});

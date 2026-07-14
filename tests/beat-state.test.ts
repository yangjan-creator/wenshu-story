import { describe, it, expect } from 'vitest';
import { computeWrittenBeats } from '@/lib/beat-state';

// computeWrittenBeats（2026-07-15）：拍是否「已入文」以正文目前是否還逐字含有該提案文字為準，
// 不是「提案曾經被接受過」就算——防幽靈徽章（2026-07-14 老爹「已入文還在」事故）。

describe('computeWrittenBeats', () => {
  it('present：payload.text 仍在正文中 → 算已入文，字數=text.length', () => {
    const applied = [{ kind: 'text-append', payload: { beat_no: 1, text: '主角出發了。' } }];
    const r = computeWrittenBeats(applied, '開場白。\n\n主角出發了。');
    expect(r.writtenBeats.has(1)).toBe(true);
    expect(r.beatChars.get(1)).toBe('主角出發了。'.length);
  });

  it('absent：payload.text 不在目前正文中（如被取代重寫換掉）→ 不算已入文', () => {
    const applied = [{ kind: 'text-append', payload: { beat_no: 1, text: '舊版句子。' } }];
    const r = computeWrittenBeats(applied, '新版句子完全不同。');
    expect(r.writtenBeats.has(1)).toBe(false);
    expect(r.beatChars.has(1)).toBe(false);
  });

  it('empty-body：正文清空 → 沒有任何拍算已入文（幽靈字數修復）', () => {
    const applied = [
      { kind: 'text-append', payload: { beat_no: 1, text: '第一拍內容。' } },
      { kind: 'text-append', payload: { beat_no: 2, text: '第二拍內容。' } },
    ];
    const r = computeWrittenBeats(applied, '');
    expect(r.writtenBeats.size).toBe(0);
    expect(r.beatChars.size).toBe(0);
  });

  it('忽略非 text-append kind（如 text-revision）與缺 beat_no 的提案', () => {
    const applied = [
      { kind: 'text-revision', payload: { anchor_quote: 'a', replacement: 'b' } },
      { kind: 'text-append', payload: { text: '沒有 beat_no 的提案。' } },
      { kind: 'text-append', payload: { beat_no: 3, text: '正常拍。' } },
    ];
    const r = computeWrittenBeats(applied, '正常拍。');
    expect([...r.writtenBeats]).toEqual([3]);
  });

  it('同一拍多個 applied text-append 都還在正文中 → 字數累加', () => {
    const applied = [
      { kind: 'text-append', payload: { beat_no: 1, text: 'AA' } },
      { kind: 'text-append', payload: { beat_no: 1, text: 'BBB' } },
    ];
    const r = computeWrittenBeats(applied, 'AA接續BBB');
    expect(r.writtenBeats.has(1)).toBe(true);
    expect(r.beatChars.get(1)).toBe(5);
  });
});

// 2026-07-15 補洞：取代重寫後正文裡是 text-revision 的 replacement——徽章不得消失
it('applied text-revision（取代重寫）的 replacement 在正文 → 該拍算已入文', () => {
  const r = computeWrittenBeats(
    [{ kind: 'text-revision', payload: { beat_no: 1, replacement: '新版拍一正文。' } }],
    '前言。\n\n新版拍一正文。',
  );
  expect(r.writtenBeats.has(1)).toBe(true);
  expect(r.beatChars.get(1)).toBe('新版拍一正文。'.length);
});

// 2026-07-16 老爹「已入文徽章滅」事故：圈選修訂（無 beat_no 的 text-revision）改掉某拍部分文字，
// 舊判準拿 append 原文逐字比對正文對不上、徽章跟著滅。修法＝沿修訂鏈演算後再比對。
describe('computeWrittenBeats：無 beat_no 的圈選修訂改過本拍部分文字（沿修訂鏈演算）', () => {
  it('append 後接一筆無 beat_no 的 revision 改了拍內文字 → 仍算已入文，字數用演算後的長度', () => {
    const applied = [
      { kind: 'text-append', payload: { beat_no: 1, text: '開頭。中段內容。結尾。' } },
      { kind: 'text-revision', payload: { anchor_quote: '中段內容', replacement: '新中段' } }, // 無 beat_no
    ];
    const r = computeWrittenBeats(applied, '開頭。新中段。結尾。');
    expect(r.writtenBeats.has(1)).toBe(true);
    expect(r.beatChars.get(1)).toBe('開頭。新中段。結尾。'.length);
  });

  it('revision 的 anchor_quote 不在該拍 base 文字內 → 對這個 base 沒有影響', () => {
    const applied = [
      { kind: 'text-append', payload: { beat_no: 1, text: '這一拍完全沒被動過。' } },
      { kind: 'text-revision', payload: { anchor_quote: '別的拍才有的句子', replacement: '不相干的替換' } },
    ];
    const r = computeWrittenBeats(applied, '這一拍完全沒被動過。');
    expect(r.writtenBeats.has(1)).toBe(true);
    expect(r.beatChars.get(1)).toBe('這一拍完全沒被動過。'.length);
  });

  it('anchor_quote 在 base 演算文字中出現不只一次 → 跳過該筆修訂（不強套，維持幽靈防護精神）', () => {
    const applied = [
      { kind: 'text-append', payload: { beat_no: 1, text: 'AA的部分和AA的另一部分。' } },
      { kind: 'text-revision', payload: { anchor_quote: 'AA', replacement: 'BB' } }, // 出現兩次，跳過
    ];
    const r = computeWrittenBeats(applied, 'AA的部分和AA的另一部分。');
    expect(r.writtenBeats.has(1)).toBe(true);
    expect(r.beatChars.get(1)).toBe('AA的部分和AA的另一部分。'.length);
  });

  it('正文清空 → 即使有修訂鏈也演算不出命中，不算已入文（幽靈防護續綠）', () => {
    const applied = [
      { kind: 'text-append', payload: { beat_no: 1, text: '開頭。中段內容。結尾。' } },
      { kind: 'text-revision', payload: { anchor_quote: '中段內容', replacement: '新中段' } },
    ];
    const r = computeWrittenBeats(applied, '');
    expect(r.writtenBeats.size).toBe(0);
    expect(r.beatChars.size).toBe(0);
  });
});

import { describe, it, expect } from 'vitest';
import { sliceForReading } from '@/lib/read-slices';

// 閱讀視圖切話：純函式測試，target 用小數字方便驗證邊界（等比例於 3000 字版行為）。

function para(len: number, ch = 'A'): string {
  return ch.repeat(len);
}

describe('sliceForReading', () => {
  it('邊界切點取離 target 最近（不切斷段落）', () => {
    // target=100 → 窗 60~140；6 段各 50 字 → 每 2 段一話（100 字），共 3 話
    const body = [para(50, 'A'), para(50, 'B'), para(50, 'C'), para(50, 'D'), para(50, 'E'), para(50, 'F')].join('\n\n');
    const out = sliceForReading([{ id: 'c1', title: '第一章', body_md: body }], 100);
    expect(out).toHaveLength(3);
    for (const s of out) {
      expect(s.chars).toBeGreaterThanOrEqual(60);
      expect(s.chars).toBeLessThanOrEqual(140);
    }
    // 段落完整未被切斷：每話唯一 part（同章）拼回去等於兩段原文
    expect(out[0].parts).toEqual([{ chapterId: 'c1', chapterTitle: '第一章', text: `${para(50, 'A')}\n\n${para(50, 'B')}` }]);
    expect(out[1].parts[0].text).toBe(`${para(50, 'C')}\n\n${para(50, 'D')}`);
    expect(out[2].parts[0].text).toBe(`${para(50, 'E')}\n\n${para(50, 'F')}`);
  });

  it('超窗大段落（>1.4x target）獨立成一話', () => {
    // target=100 → max=140；夾在兩段小段落之間的 200 字大段獨立
    const body = [para(50, 'A'), para(50, 'B'), para(200, 'X'), para(50, 'C'), para(50, 'D')].join('\n\n');
    const out = sliceForReading([{ id: 'c1', title: '第一章', body_md: body }], 100);
    expect(out).toHaveLength(3);
    expect(out[0].parts[0].text).toBe(`${para(50, 'A')}\n\n${para(50, 'B')}`);
    expect(out[1].parts).toEqual([{ chapterId: 'c1', chapterTitle: '第一章', text: para(200, 'X') }]);
    expect(out[1].chars).toBe(200);
    expect(out[2].parts[0].text).toBe(`${para(50, 'C')}\n\n${para(50, 'D')}`);
  });

  it('跨章話記錄兩邊來源', () => {
    // target=100 → 窗 60~140；c1 一段 60 字 + c2 一段 60 字 = 122 字，在窗內較接近 target → 合成一話
    const out = sliceForReading(
      [
        { id: 'c1', title: '青禾村', body_md: para(60, 'A') },
        { id: 'c2', title: '離鎮', body_md: para(60, 'B') },
      ],
      100,
    );
    expect(out).toHaveLength(1);
    expect(out[0].parts).toEqual([
      { chapterId: 'c1', chapterTitle: '青禾村', text: para(60, 'A') },
      { chapterId: 'c2', chapterTitle: '離鎮', text: para(60, 'B') },
    ]);
    expect(out[0].chars).toBe(122);
  });

  it('空輸入（無正文或全空白）→ 空陣列', () => {
    expect(sliceForReading([])).toEqual([]);
    expect(sliceForReading([{ id: 'c1', title: '空章', body_md: '' }, { id: 'c2', title: '空白章', body_md: '   \n\n  ' }])).toEqual([]);
  });
});

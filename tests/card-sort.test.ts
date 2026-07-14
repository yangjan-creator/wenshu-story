import { describe, it, expect } from 'vitest';
import { sortCards, type SortableCard } from '@/lib/card-sort';

// 卡列表排序純函式（2026-07-14 老爹拍：星數／種類／首字）。

const fixture: SortableCard[] = [
  { title: '阿明', type: 'character', fact_count: 3, fields: { stars: 2 } },
  { title: '玄澈', type: 'character', fact_count: 5, fields: { stars: 4 } },
  { title: '烈風堂', type: 'faction', fact_count: 1, fields: { stars: 4 } },
  { title: '青雲劍', type: 'object', fact_count: 2, fields: {} }, // 無 stars ＝ 0
  { title: '玄天塔', type: 'location', fact_count: 0, fields: null },
];

describe('sortCards', () => {
  it('stars：星數高到低；同星數比事實條數；再同分按標題排', () => {
    const out = sortCards(fixture, 'stars').map((c) => c.title);
    expect(out).toEqual(['玄澈', '烈風堂', '阿明', '青雲劍', '玄天塔']);
  });

  it('type：依 CARD_TYPE_ORDER（character>object>faction>location…）；同類再依星數', () => {
    const out = sortCards(fixture, 'type').map((c) => c.title);
    expect(out).toEqual(['玄澈', '阿明', '青雲劍', '烈風堂', '玄天塔']);
  });

  it('title：依標題（zh-Hant-TW）排序', () => {
    const out = sortCards(fixture, 'title').map((c) => c.title);
    const expected = [...fixture].map((c) => c.title).sort((a, b) => a.localeCompare(b, 'zh-Hant-TW'));
    expect(out).toEqual(expected);
  });

  it('不改動原陣列（回傳新陣列）', () => {
    const before = fixture.map((c) => c.title);
    sortCards(fixture, 'stars');
    expect(fixture.map((c) => c.title)).toEqual(before);
  });
});

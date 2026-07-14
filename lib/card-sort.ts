import { CARD_TYPE_ORDER } from '@/lib/card-colors';

// 卡列表排序（2026-07-14 老爹拍：星數／種類／首字 三種排序）。純函式，UI 與測試共用。
export type SortMode = 'stars' | 'type' | 'title';

export type SortableCard = {
  title: string; type: string; fact_count?: number; fields?: { stars?: number } | null;
};

function starsOf(c: SortableCard): number { return c.fields?.stars ?? 0; }
function typeRank(t: string): number {
  const i = CARD_TYPE_ORDER.indexOf(t);
  return i < 0 ? CARD_TYPE_ORDER.length : i;
}

export function sortCards<T extends SortableCard>(cards: T[], mode: SortMode): T[] {
  const out = [...cards];
  if (mode === 'stars') {
    out.sort((a, b) =>
      starsOf(b) - starsOf(a)
      || (b.fact_count ?? 0) - (a.fact_count ?? 0)
      || a.title.localeCompare(b.title, 'zh-Hant-TW'));
  } else if (mode === 'type') {
    out.sort((a, b) => typeRank(a.type) - typeRank(b.type) || starsOf(b) - starsOf(a));
  } else {
    out.sort((a, b) => a.title.localeCompare(b.title, 'zh-Hant-TW'));
  }
  return out;
}

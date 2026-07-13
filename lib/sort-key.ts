// 分數排序鍵（SPEC S-2/C-2.1）：插入＝取前後中點，永不重編全表。卡事實條/章節/拍/事件共用。
const STEP = 1000;

export function between(prev: number | null, next: number | null): number {
  if (prev == null && next == null) return STEP;
  if (prev == null) return next! / 2;
  if (next == null) return prev + STEP;
  return (prev + next) / 2;
}

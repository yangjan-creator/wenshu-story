// §18.3 卡型色彩＋圖示雙編碼（不靠顏色孤立傳義）。CSS 變數在 globals.css。
export const CARD_TYPE_META: Record<string, { label: string; icon: string; cssVar: string }> = {
  character: { label: '人物', icon: '👤', cssVar: 'var(--c-character)' },
  object:    { label: '物件', icon: '⚙', cssVar: 'var(--c-object)' },
  faction:   { label: '勢力', icon: '⚑', cssVar: 'var(--c-faction)' },
  location:  { label: '地點', icon: '⛰', cssVar: 'var(--c-location)' },
  term:      { label: '術語', icon: '✦', cssVar: 'var(--c-term)' },
  lore:      { label: '背景', icon: '📜', cssVar: 'var(--c-lore)' },
  rule:      { label: '鐵律', icon: '⚖', cssVar: 'var(--c-rule)' },
  style:     { label: '風格', icon: '✒', cssVar: 'var(--c-style)' },
};
export const CARD_TYPE_ORDER = ['character', 'object', 'faction', 'location', 'term', 'lore', 'rule', 'style'];

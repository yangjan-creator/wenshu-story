import type { Lang } from './types';

// 數字類在地化格式（純字串轉換以外的部分）：中文用「萬字」級距與「字」；
// 英文沒有「萬」這個單位，改用千分位 + "characters"／"k characters"。
// 這兩個函式集中處理全站所有字數顯示，換算邏輯只有一份。

/** 精確字數（章節/正文/發佈話等）：中文「12,345 字」、英文「12,345 characters」。 */
export function formatCharCount(n: number, lang: Lang): string {
  return lang === 'en' ? `${n.toLocaleString('en-US')} characters` : `${n.toLocaleString('zh-TW')} 字`;
}

/** 萬字級距字數（書庫總字數、篇幅計畫目標字數等大數字）：拆成 value/unit 供 JSX 局部加粗，
 * text 是兩者串好的完整字串，不需要局部樣式時直接用。 */
export function formatWanChars(n: number, lang: Lang, digits = 1): { value: string; unit: string; text: string } {
  const value = lang === 'en' ? (n / 1000).toFixed(digits) : (n / 10000).toFixed(digits);
  const unit = lang === 'en' ? 'k characters' : '萬字';
  return { value, unit, text: `${value} ${unit}` };
}

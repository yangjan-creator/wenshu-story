// i18n 型別與共用常數（無 client/server 依賴，兩邊都能 import）。
export type Lang = 'zh' | 'en';
export const LANG_COOKIE = 'story_lang';
export const DEFAULT_LANG: Lang = 'zh';

export function normalizeLang(v: string | undefined | null): Lang {
  return v === 'en' ? 'en' : DEFAULT_LANG;
}

'use client';
import { createContext, useContext, type ReactNode } from 'react';
import { translate } from './translate';
import type { DictKey } from './zh';
import { type Lang, LANG_COOKIE } from './types';

export type { Lang, DictKey };
export { LANG_COOKIE, translate };

const LangContext = createContext<Lang>('zh');

/** 包在 RootLayout：server 端讀 cookie 決定初始語言，往下全靠 context，不用逐層傳 prop。 */
export function I18nProvider({ lang, children }: { lang: Lang; children: ReactNode }) {
  return <LangContext.Provider value={lang}>{children}</LangContext.Provider>;
}

export function useLang(): Lang {
  return useContext(LangContext);
}

/** 就地 t(key, vars?) 用法：const t = useT(); t('writer.saveButton') */
export function useT() {
  const lang = useLang();
  return (key: DictKey, vars?: Record<string, string | number>) => translate(lang, key, vars);
}

/** 切語言：寫 cookie 後整頁 reload——RSC payload 需要重新從 server 讀 cookie，
 * reload 比追 router.refresh() 在 layout 這層的重渲染語意更保證正確（見 SPEC 討論）。 */
export function setLang(lang: Lang) {
  document.cookie = `${LANG_COOKIE}=${lang}; path=/; max-age=31536000; samesite=lax`;
  window.location.reload();
}

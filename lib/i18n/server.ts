import { cookies } from 'next/headers';
import { translate } from './translate';
import type { DictKey } from './zh';
import { LANG_COOKIE, normalizeLang, type Lang } from './types';

/** Server component 專用：讀 story_lang cookie 決定語言，不經 React context
 * （server component 樹不能用 client context）。 */
export async function getServerLang(): Promise<Lang> {
  const c = await cookies();
  return normalizeLang(c.get(LANG_COOKIE)?.value);
}

/** Server component 版 t()：{ lang, t } 一次拿齊，不用另外呼叫 getServerLang() 兩次。 */
export async function getServerT(): Promise<{ lang: Lang; t: (key: DictKey, vars?: Record<string, string | number>) => string }> {
  const lang = await getServerLang();
  return { lang, t: (key: DictKey, vars?: Record<string, string | number>) => translate(lang, key, vars) };
}

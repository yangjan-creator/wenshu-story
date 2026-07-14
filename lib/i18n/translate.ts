// 純函式 translate()：client（index.tsx 的 useT）與 server（server.ts 的 getServerT）
// 兩邊共用同一份實作，避免 server 端 import 到標了 'use client' 的模組。
import { zh, type DictKey } from './zh';
import { en } from './en';
import type { Lang } from './types';

const DICTS: Record<Lang, Record<DictKey, string>> = { zh, en };

/** key 裡的 {name} 佔位符替換——不需要 ICU 複數/性別，全站字串都是簡單樣板。 */
export function translate(lang: Lang, key: DictKey, vars?: Record<string, string | number>): string {
  let s: string = DICTS[lang][key] ?? zh[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

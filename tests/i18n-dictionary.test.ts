import { describe, it, expect } from 'vitest';
import { zh } from '@/lib/i18n/zh';
import { en } from '@/lib/i18n/en';

// 字典一致性（2026-07-17 整站 i18n）：zh 是 SoT，en 必須鍵集合完全相等、無空值——
// 少一個鍵＝英文版某處會掉回中文字串（translate() 的 fallback 撿 zh），多一個鍵＝孤兒翻譯，
// 兩種都代表某次改動漏了同步另一份字典。

describe('i18n 字典（zh/en）一致性', () => {
  const zhKeys = Object.keys(zh).sort();
  const enKeys = Object.keys(en).sort();

  it('en 沒有漏掉 zh 的任何鍵', () => {
    const missing = zhKeys.filter((k) => !(k in en));
    expect(missing).toEqual([]);
  });

  it('en 沒有 zh 沒有的多餘鍵', () => {
    const extra = enKeys.filter((k) => !(k in zh));
    expect(extra).toEqual([]);
  });

  it('鍵集合完全相等', () => {
    expect(enKeys).toEqual(zhKeys);
  });

  it('zh 沒有空值', () => {
    const empty = Object.entries(zh).filter(([, v]) => typeof v !== 'string' || v.trim() === '');
    expect(empty).toEqual([]);
  });

  it('en 沒有空值', () => {
    const empty = Object.entries(en).filter(([, v]) => typeof v !== 'string' || v.trim() === '');
    expect(empty).toEqual([]);
  });

  it('至少涵蓋主要頁面/元件命名空間（防字典整份漏接）', () => {
    const namespaces = new Set(zhKeys.map((k) => k.split('.')[0]));
    for (const ns of [
      'common', 'login', 'help', 'tabs', 'projects', 'wizard', 'settings', 'modelSettings',
      'chapterPage', 'writer', 'cardsPage', 'cards', 'structurePage', 'structure',
      'foreshadowsPage', 'foreshadow', 'chat', 'publish', 'readPage', 'readView', 'publicRead',
    ]) {
      expect(namespaces.has(ns)).toBe(true);
    }
  });
});

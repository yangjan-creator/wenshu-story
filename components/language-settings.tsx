'use client';
import { useLang, useT, setLang, type Lang } from '@/lib/i18n';

// 介面語言切換（2026-07-17 老爹「設定可以調整語言。整個系統要有英文版」）：寫 story_lang
// cookie 後整頁 reload，server 端 layout 重讀 cookie，全站文字（連公開閱讀站）跟著換。
export default function LanguageSettings() {
  const lang = useLang();
  const t = useT();
  return (
    <select
      className="input w-full"
      aria-label={t('settings.languageLabel')}
      value={lang}
      onChange={(e) => setLang(e.target.value as Lang)}
    >
      <option value="zh">{t('settings.langOptionZh')}</option>
      <option value="en">{t('settings.langOptionEn')}</option>
    </select>
  );
}

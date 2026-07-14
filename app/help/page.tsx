import Link from 'next/link';
import { getServerT } from '@/lib/i18n/server';

// 2026-07-13 老爹拍「記得要有設定頁、說明頁」：白話操作指南，靜態頁零依賴。
export default async function Help() {
  const { t } = await getServerT();
  return (
    <main className="max-w-3xl mx-auto px-6 py-10">
      <div className="flex items-end justify-between mb-8">
        <div>
          <h1 className="h-display text-4xl">{t('help.title')}</h1>
          <p className="hint mt-1">{t('help.subtitle')}</p>
        </div>
        <Link href="/projects" className="hint">{t('common.backToLibrary')}</Link>
      </div>

      <div className="grid gap-5">
        <section className="panel p-5 grid gap-2">
          <h2 className="text-lg font-black" style={{ fontFamily: 'var(--font-serif)' }}>{t('help.section1Title')}</h2>
          <ol className="grid gap-1.5 text-sm list-decimal pl-5">
            <li>{t('help.section1Item1')}</li>
            <li>{t('help.section1Item2')}</li>
            <li>{t('help.section1Item3')}</li>
            <li>{t('help.section1Item4')}</li>
            <li>{t('help.section1Item5')}</li>
          </ol>
        </section>

        <section className="panel p-5 grid gap-2">
          <h2 className="text-lg font-black" style={{ fontFamily: 'var(--font-serif)' }}>{t('help.section2Title')}</h2>
          <ul className="grid gap-1.5 text-sm list-disc pl-5">
            <li>{t('help.section2Item1')}</li>
            <li>{t('help.section2Item2')}</li>
            <li>{t('help.section2Item3')}</li>
            <li>{t('help.section2Item4')}</li>
          </ul>
        </section>

        <section className="panel p-5 grid gap-2">
          <h2 className="text-lg font-black" style={{ fontFamily: 'var(--font-serif)' }}>{t('help.section3Title')}</h2>
          <ul className="grid gap-1.5 text-sm list-disc pl-5">
            <li>{t('help.section3Item1')}</li>
            <li><b style={{ color: 'var(--verd-deep)' }}>{t('help.section3Item2Bold')}</b>{t('help.section3Item2Rest')}</li>
            <li><b style={{ color: 'var(--danger)' }}>{t('help.section3Item3Bold')}</b>{t('help.section3Item3Rest')}</li>
            <li>{t('help.section3Item4')}</li>
          </ul>
        </section>

        <section className="panel p-5 grid gap-2">
          <h2 className="text-lg font-black" style={{ fontFamily: 'var(--font-serif)' }}>{t('help.section4Title')}</h2>
          <ul className="grid gap-1.5 text-sm list-disc pl-5">
            <li>{t('help.section4Item1')}</li>
            <li>{t('help.section4Item2')}</li>
          </ul>
        </section>

        <section className="panel p-5 grid gap-2">
          <h2 className="text-lg font-black" style={{ fontFamily: 'var(--font-serif)' }}>{t('help.section5Title')}</h2>
          <ul className="grid gap-1.5 text-sm list-disc pl-5">
            <li>{t('help.section5Item1')}</li>
            <li>{t('help.section5Item2')}</li>
            <li>{t('help.section5Item3')}</li>
          </ul>
        </section>

        <section className="panel p-5 grid gap-2">
          <h2 className="text-lg font-black" style={{ fontFamily: 'var(--font-serif)' }}>{t('help.section6Title')}</h2>
          <ul className="grid gap-1.5 text-sm list-disc pl-5">
            <li>{t('help.section6Item1')}</li>
            <li>{t('help.section6Item2')}</li>
            <li>{t('help.section6Item3')}</li>
          </ul>
        </section>

        <section className="panel p-5 grid gap-2">
          <h2 className="text-lg font-black" style={{ fontFamily: 'var(--font-serif)' }}>{t('help.section7Title')}</h2>
          <p className="text-sm">
            <Link href="/settings" style={{ color: 'var(--verd)', fontWeight: 700 }}>{t('help.settingsLink')}</Link>
            {t('help.section7Body')}
          </p>
        </section>
      </div>
    </main>
  );
}

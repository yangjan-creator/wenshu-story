import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { isAuthed } from '@/lib/auth';
import { getServerT } from '@/lib/i18n/server';
import ModelSettings from '@/components/model-settings';
import LanguageSettings from '@/components/language-settings';

export const dynamic = 'force-dynamic';

export default async function Settings() {
  const h = await headers();
  if (!isAuthed(new Request('http://x/', { headers: { cookie: h.get('cookie') ?? '' } }))) redirect('/login');
  const { t } = await getServerT();
  return (
    <main className="max-w-xl mx-auto p-8">
      <div className="mb-6">
        <Link href="/projects" className="hint">{t('common.backToLibrary')}</Link>
        <h1 className="h-display text-3xl mt-2">{t('settings.title')}</h1>
      </div>
      <section className="panel p-6 grid gap-4">
        <h2 className="label text-base">{t('settings.languageSectionTitle')}</h2>
        <LanguageSettings />
      </section>
      <section className="panel p-6 mt-4">
        <h2 className="label text-base mb-4">{t('settings.modelSectionTitle')}</h2>
        <ModelSettings />
      </section>
    </main>
  );
}

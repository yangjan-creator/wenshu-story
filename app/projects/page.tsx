import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { isAuthed } from '@/lib/auth';
import { listProjects } from '@/lib/repos/projects';
import { getServerT } from '@/lib/i18n/server';
import { formatWanChars } from '@/lib/i18n/format';

export const dynamic = 'force-dynamic';

export default async function Projects() {
  const h = await headers();
  if (!isAuthed(new Request('http://x/', { headers: { cookie: h.get('cookie') ?? '' } }))) redirect('/login');
  const projects = await listProjects();
  const { t, lang } = await getServerT();
  return (
    <main className="max-w-3xl mx-auto px-6 py-10">
      <div className="flex items-end justify-between mb-8">
        <div>
          <h1 className="h-display text-4xl">{t('projects.title')}</h1>
          <p className="hint mt-1">{t('projects.subtitle')}</p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/help" className="hint" title={t('projects.helpTitle')}>{t('projects.helpLink')}</Link>
          <Link href="/settings" className="hint" title={t('projects.settingsTitle')}>{t('projects.settingsLink')}</Link>
          <Link href="/projects/new" className="btn-primary">{t('projects.newBookButton')}</Link>
        </div>
      </div>
      <div className="grid gap-4">
        {projects.map((p) => {
          const lp = p.params?.length_plan;
          return (
            <Link href={`/projects/${p.id}/cards`} key={p.id} className="panel card-item p-5 block">
              <div className="flex items-baseline justify-between gap-4">
                <b className="text-lg" style={{ fontFamily: 'var(--font-serif)' }}>{p.name}</b>
                <span className="hint meta-num shrink-0">
                  {p.total_chars > 0 ? `${t('projects.writtenPrefix')}${formatWanChars(p.total_chars, lang).text}` : t('projects.notStarted')}
                  {lp && `${t('projects.targetPrefix')}${formatWanChars(lp.targetWords, lang, 0).text}`}
                </span>
              </div>
              {lp && (
                <p className="hint meta-num mt-1.5">
                  {t('projects.aboutPrefix')}<b style={{ color: 'var(--bronze)' }}>{lp.chaptersNeeded}</b>
                  {t('projects.chaptersMidDot')}
                  <b style={{ color: 'var(--bronze)' }}>{lp.beatsNeeded}</b>
                  {t('projects.beatsAndPerBeat', { wordsPerBeat: lp.wordsPerBeat })}
                  <span className="mx-2" style={{ color: 'var(--line-strong)' }}>│</span>
                  {lp.perVolume.map((v: any) => t('projects.perVolumeLine', { title: v.title, chapters: v.chapters })).join('｜')}
                </p>
              )}
            </Link>
          );
        })}
        {projects.length === 0 && (
          <div className="panel-wash p-10 text-center">
            <p className="hint">{t('projects.emptyLibrary')}</p>
          </div>
        )}
      </div>
    </main>
  );
}

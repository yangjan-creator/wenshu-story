import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { isAuthed } from '@/lib/auth';
import { getChapter, listChapters } from '@/lib/repos/chapters';
import { getProject } from '@/lib/repos/projects';
import { getServerT } from '@/lib/i18n/server';
import Writer from '@/components/writer';
import ChatDock from '@/components/chat-dock';

export const dynamic = 'force-dynamic';

export default async function ChapterPage({ params }: { params: Promise<{ id: string }> }) {
  const h = await headers();
  if (!isAuthed(new Request('http://x/', { headers: { cookie: h.get('cookie') ?? '' } }))) redirect('/login');
  const { id } = await params;
  const ch = await getChapter(id);
  if (!ch) redirect('/projects');
  const project = await getProject(ch.project_id);
  const displayNo = (await listChapters(ch.project_id)).find((c) => c.id === id)?.display_no ?? 0;
  const { t } = await getServerT();
  return (
    <main className="max-w-6xl mx-auto px-6 py-8">
      <div className="mb-6">
        <Link href={`/projects/${ch.project_id}/structure`} className="hint">{t('chapterPage.backToChapters')}</Link>
        <h1 className="h-display text-3xl mt-1">{t('chapterPage.chapterHeading', { n: displayNo })} {ch.title && `〈${ch.title}〉`}</h1>
        <p className="hint mt-0.5">{project?.name}｜{ch.outline_md || t('chapterPage.noOutlineYet')}</p>
      </div>
      <Writer chapterId={id} />
      <ChatDock projectId={ch.project_id} chapterId={id} chapterTitle={ch.title} />
    </main>
  );
}

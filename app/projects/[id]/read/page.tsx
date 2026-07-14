import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { isAuthed } from '@/lib/auth';
import { getProject } from '@/lib/repos/projects';
import { listChapterBodies } from '@/lib/repos/chapters';
import { sliceForReading } from '@/lib/read-slices';
import { getServerT } from '@/lib/i18n/server';
import ProjectTabs from '@/components/project-tabs';
import ReadView from '@/components/read-view';
import PublishPanel from '@/components/publish-panel';

export const dynamic = 'force-dynamic';

export default async function ReadPage({ params }: { params: Promise<{ id: string }> }) {
  const h = await headers();
  if (!isAuthed(new Request('http://x/', { headers: { cookie: h.get('cookie') ?? '' } }))) redirect('/login');
  const { id } = await params;
  const project = await getProject(id);
  if (!project) redirect('/projects');
  const chapters = await listChapterBodies(id);
  const slices = sliceForReading(chapters);
  const { t } = await getServerT();
  return (
    <main className="max-w-6xl mx-auto px-6 py-8">
      <div className="mb-6">
        <Link href="/projects" className="hint">{t('common.backToLibrary')}</Link>
        <h1 className="h-display text-3xl mt-1">{project.name}{t('readPage.titleSuffix')}</h1>
        <p className="hint mt-0.5">{t('readPage.subtitle')}</p>
        <ProjectTabs projectId={id} active="read" />
      </div>
      <ReadView slices={slices} />
      <div className="mt-6">
        <PublishPanel projectId={id} />
      </div>
    </main>
  );
}

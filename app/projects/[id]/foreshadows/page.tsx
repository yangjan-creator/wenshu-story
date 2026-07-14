import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { isAuthed } from '@/lib/auth';
import { getProject } from '@/lib/repos/projects';
import { getServerT } from '@/lib/i18n/server';
import ProjectTabs from '@/components/project-tabs';
import ForeshadowLedger from '@/components/foreshadow-ledger';

export const dynamic = 'force-dynamic';

export default async function ForeshadowsPage({ params }: { params: Promise<{ id: string }> }) {
  const h = await headers();
  if (!isAuthed(new Request('http://x/', { headers: { cookie: h.get('cookie') ?? '' } }))) redirect('/login');
  const { id } = await params;
  const project = await getProject(id);
  if (!project) redirect('/projects');
  const { t } = await getServerT();
  return (
    <main className="max-w-6xl mx-auto px-6 py-8">
      <div className="mb-6">
        <Link href="/projects" className="hint">{t('common.backToLibrary')}</Link>
        <h1 className="h-display text-3xl mt-1">{project.name}{t('foreshadowsPage.titleSuffix')}</h1>
        <p className="hint mt-0.5">{t('foreshadowsPage.subtitle')}</p>
        <ProjectTabs projectId={id} active="foreshadows" />
      </div>
      <ForeshadowLedger projectId={id} />
    </main>
  );
}

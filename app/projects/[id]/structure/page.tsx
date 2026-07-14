import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { isAuthed } from '@/lib/auth';
import { getProject } from '@/lib/repos/projects';
import { getServerT } from '@/lib/i18n/server';
import { formatWanChars } from '@/lib/i18n/format';
import ProjectTabs from '@/components/project-tabs';
import StructureWorkbench from '@/components/structure-workbench';
import ChatDock from '@/components/chat-dock';

export const dynamic = 'force-dynamic';

export default async function StructurePage({ params }: { params: Promise<{ id: string }> }) {
  const h = await headers();
  if (!isAuthed(new Request('http://x/', { headers: { cookie: h.get('cookie') ?? '' } }))) redirect('/login');
  const { id } = await params;
  const project = await getProject(id);
  if (!project) redirect('/projects');
  const lp = project.params?.length_plan;
  const { t, lang } = await getServerT();
  return (
    <main className="max-w-6xl mx-auto px-6 py-8">
      <div className="mb-6">
        <Link href="/projects" className="hint">{t('common.backToLibrary')}</Link>
        <h1 className="h-display text-3xl mt-1">{project.name}{t('structurePage.titleSuffix')}</h1>
        {lp && (
          <p className="hint mt-0.5 meta-num">
            {t('structurePage.lengthPlanPrefix')}{formatWanChars(lp.targetWords, lang, 0).text} ≈ {t('common.chaptersCount', { n: lp.chaptersNeeded })} · {t('common.beatsCount', { n: lp.beatsNeeded })}
          </p>
        )}
        <ProjectTabs projectId={id} active="structure" />
      </div>
      <StructureWorkbench projectId={id} />
      <ChatDock projectId={id} />
    </main>
  );
}

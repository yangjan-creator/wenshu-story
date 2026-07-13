import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { isAuthed } from '@/lib/auth';
import { getProject } from '@/lib/repos/projects';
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
  return (
    <main className="max-w-6xl mx-auto px-6 py-8">
      <div className="mb-6">
        <Link href="/projects" className="hint">← 回書庫</Link>
        <h1 className="h-display text-3xl mt-1">{project.name} · 章節</h1>
        {lp && (
          <p className="hint mt-0.5 meta-num">
            篇幅計畫：{(lp.targetWords / 10000).toFixed(0)} 萬字 ≈ {lp.chaptersNeeded} 章 · {lp.beatsNeeded} 拍
          </p>
        )}
        <ProjectTabs projectId={id} active="structure" />
      </div>
      <StructureWorkbench projectId={id} />
      <ChatDock projectId={id} />
    </main>
  );
}

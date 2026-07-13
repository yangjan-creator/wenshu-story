import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { isAuthed } from '@/lib/auth';
import { getProject } from '@/lib/repos/projects';
import ProjectTabs from '@/components/project-tabs';
import CardsWorkbench from '@/components/cards-workbench';

export const dynamic = 'force-dynamic';

export default async function CardsPage({ params }: { params: Promise<{ id: string }> }) {
  const h = await headers();
  if (!isAuthed(new Request('http://x/', { headers: { cookie: h.get('cookie') ?? '' } }))) redirect('/login');
  const { id } = await params;
  const project = await getProject(id);
  if (!project) redirect('/projects');
  return (
    <main className="max-w-6xl mx-auto px-6 py-8">
      <div className="mb-6">
        <Link href="/projects" className="hint">← 回書庫</Link>
        <h1 className="h-display text-3xl mt-1">{project.name} · 設定庫</h1>
        <p className="hint mt-0.5">世界的真相都在卡上——先養卡，再寫章</p>
        <ProjectTabs projectId={id} active="cards" />
      </div>
      <CardsWorkbench projectId={id} projectName={project.name} />
    </main>
  );
}

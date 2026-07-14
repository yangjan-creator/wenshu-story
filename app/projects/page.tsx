import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { isAuthed } from '@/lib/auth';
import { listProjects } from '@/lib/repos/projects';

export const dynamic = 'force-dynamic';

export default async function Projects() {
  const h = await headers();
  if (!isAuthed(new Request('http://x/', { headers: { cookie: h.get('cookie') ?? '' } }))) redirect('/login');
  const projects = await listProjects();
  return (
    <main className="max-w-3xl mx-auto px-6 py-10">
      <div className="flex items-end justify-between mb-8">
        <div>
          <h1 className="h-display text-4xl">文樞 · 書庫</h1>
          <p className="hint mt-1">每本書一個世界，互不相擾</p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/help" className="hint" title="使用說明">❓ 說明</Link>
          <Link href="/settings" className="hint" title="後台設定">⚙ 設定</Link>
          <Link href="/projects/new" className="btn-primary">＋ 開新書</Link>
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
                  {p.total_chars > 0 ? `已寫 ${(p.total_chars / 10000).toFixed(1)} 萬字` : '尚未動筆'}
                  {lp && ` / 目標 ${(lp.targetWords / 10000).toFixed(0)} 萬字`}
                </span>
              </div>
              {lp && (
                <p className="hint meta-num mt-1.5">
                  約 <b style={{ color: 'var(--bronze)' }}>{lp.chaptersNeeded}</b> 章 ·{' '}
                  <b style={{ color: 'var(--bronze)' }}>{lp.beatsNeeded}</b> 拍 · 每拍 ≈ {lp.wordsPerBeat} 字
                  <span className="mx-2" style={{ color: 'var(--line-strong)' }}>│</span>
                  {lp.perVolume.map((v: any) => `${v.title} ${v.chapters}`).join('｜')}
                </p>
              )}
            </Link>
          );
        })}
        {projects.length === 0 && (
          <div className="panel-wash p-10 text-center">
            <p className="hint">書庫還是空的——按右上「＋ 開新書」，先定篇幅計畫。</p>
          </div>
        )}
      </div>
    </main>
  );
}

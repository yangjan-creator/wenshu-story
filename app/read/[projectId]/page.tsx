import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getPublicBook, listProjectPublications } from '@/lib/repos/publications';

export const dynamic = 'force-dynamic';

export default async function PublicBookPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const book = await getPublicBook(projectId);
  if (!book) notFound();
  const episodes = await listProjectPublications(projectId);
  return (
    <main className="reader-public-shell">
      <Link href="/read" className="hint">← 回閱讀站</Link>
      <header className="reader-book-hero">
        <p className="label" style={{ color: 'var(--bronze)' }}>公開連載</p>
        <h1 className="h-display reader-hero-title">{book.name}</h1>
        <p className="reader-hero-copy meta-num">{book.episode_count} 話 · {(book.total_chars / 10000).toFixed(2)} 萬字 · 已發佈快照</p>
      </header>
      <section className="panel p-4 grid gap-2">
        {episodes.map((ep) => (
          <Link key={ep.id} href={`/read/${projectId}/${ep.episode_no}`} className="reader-episode-row">
            <span className="tag-chip meta-num">第 {ep.episode_no} 話</span>
            <b>{ep.title}</b>
            <span className="hint meta-num">{ep.body_md.length.toLocaleString('zh-TW')} 字</span>
          </Link>
        ))}
      </section>
    </main>
  );
}

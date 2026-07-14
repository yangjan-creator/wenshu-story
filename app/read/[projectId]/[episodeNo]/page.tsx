import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getPublicBook, getPublicEpisode, listProjectPublications } from '@/lib/repos/publications';

export const dynamic = 'force-dynamic';

export default async function PublicEpisodePage({ params }: { params: Promise<{ projectId: string; episodeNo: string }> }) {
  const { projectId, episodeNo } = await params;
  const no = Number(episodeNo);
  if (!Number.isInteger(no) || no < 1) notFound();
  const [book, episode, episodes] = await Promise.all([
    getPublicBook(projectId),
    getPublicEpisode(projectId, no),
    listProjectPublications(projectId),
  ]);
  if (!book || !episode) notFound();
  const nos = episodes.map((ep) => ep.episode_no);
  const idx = nos.indexOf(no);
  const prev = idx > 0 ? nos[idx - 1] : null;
  const next = idx >= 0 && idx < nos.length - 1 ? nos[idx + 1] : null;

  return (
    <main className="reader-public-shell reader-article-shell">
      <nav className="reader-topnav">
        <Link href={`/read/${projectId}`}>← {book.name}</Link>
        <Link href="/read">閱讀站</Link>
      </nav>
      <article className="reader-article">
        <p className="label meta-num" style={{ color: 'var(--bronze)' }}>第 {episode.episode_no} 話</p>
        <h1>{episode.title}</h1>
        <div className="reader-body">
          {episode.body_md.split(/\n\n+/).map((para, i) => (
            <p key={i}>{para}</p>
          ))}
        </div>
      </article>
      <div className="reader-pager">
        {prev ? <Link className="btn-primary" href={`/read/${projectId}/${prev}`}>← 上一話</Link> : <span />}
        {next ? <Link className="btn-primary" href={`/read/${projectId}/${next}`}>下一話 →</Link> : <span />}
      </div>
    </main>
  );
}

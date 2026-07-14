import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getPublicBook, getPublicEpisode, listProjectPublications } from '@/lib/repos/publications';
import { getServerT } from '@/lib/i18n/server';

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
  const { t } = await getServerT();

  return (
    <main className="reader-public-shell reader-article-shell">
      <nav className="reader-topnav">
        <Link href={`/read/${projectId}`}>← {book.name}</Link>
        <Link href="/read">{t('publicRead.homeTitle')}</Link>
      </nav>
      <article className="reader-article">
        <p className="label meta-num" style={{ color: 'var(--bronze)' }}>{t('publicRead.episodeLabel', { n: episode.episode_no })}</p>
        <h1>{episode.title}</h1>
        <div className="reader-body">
          {episode.body_md.split(/\n\n+/).map((para, i) => (
            <p key={i}>{para}</p>
          ))}
        </div>
      </article>
      <div className="reader-pager">
        {prev ? <Link className="btn-primary" href={`/read/${projectId}/${prev}`}>{t('readView.prevEpisode')}</Link> : <span />}
        {next ? <Link className="btn-primary" href={`/read/${projectId}/${next}`}>{t('readView.nextEpisode')}</Link> : <span />}
      </div>
    </main>
  );
}

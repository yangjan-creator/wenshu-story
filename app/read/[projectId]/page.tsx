import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getPublicBook, listProjectPublications } from '@/lib/repos/publications';
import { getServerT } from '@/lib/i18n/server';
import { formatCharCount, formatWanChars } from '@/lib/i18n/format';

export const dynamic = 'force-dynamic';

export default async function PublicBookPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const book = await getPublicBook(projectId);
  if (!book) notFound();
  const episodes = await listProjectPublications(projectId);
  const { t, lang } = await getServerT();
  return (
    <main className="reader-public-shell">
      <Link href="/read" className="hint">{t('publicRead.backToSite')}</Link>
      <header className="reader-book-hero">
        <p className="label" style={{ color: 'var(--bronze)' }}>{t('publicRead.serialEyebrow')}</p>
        <h1 className="h-display reader-hero-title">{book.name}</h1>
        <p className="reader-hero-copy meta-num">
          {t('publicRead.episodeCount', { n: book.episode_count })} · {formatWanChars(book.total_chars, lang, 2).text}{t('publicRead.publishedSnapshotSuffix')}
        </p>
      </header>
      <section className="panel p-4 grid gap-2">
        {episodes.map((ep) => (
          <Link key={ep.id} href={`/read/${projectId}/${ep.episode_no}`} className="reader-episode-row">
            <span className="tag-chip meta-num">{t('publicRead.episodeLabel', { n: ep.episode_no })}</span>
            <b>{ep.title}</b>
            <span className="hint meta-num">{formatCharCount(ep.body_md.length, lang)}</span>
          </Link>
        ))}
      </section>
    </main>
  );
}

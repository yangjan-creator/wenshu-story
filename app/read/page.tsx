import Link from 'next/link';
import { listPublicBooks } from '@/lib/repos/publications';
import { getServerT } from '@/lib/i18n/server';
import { formatWanChars } from '@/lib/i18n/format';

export const dynamic = 'force-dynamic';

export default async function PublicReadHome() {
  const books = await listPublicBooks();
  const { t, lang } = await getServerT();
  return (
    <main className="reader-public-shell">
      <header className="reader-hero">
        <p className="label" style={{ color: 'var(--bronze)' }}>{t('publicRead.eyebrow')}</p>
        <h1 className="h-display reader-hero-title">{t('publicRead.homeTitle')}</h1>
        <p className="reader-hero-copy">{t('publicRead.homeCopy')}</p>
      </header>
      <section className="reader-shelf" aria-label={t('publicRead.homeTitle')}>
        {books.map((book) => (
          <Link href={`/read/${book.id}`} key={book.id} className="reader-book-card">
            <span className="reader-book-spine" />
            <span className="label">{t('publicRead.ongoingChip')}</span>
            <h2>{book.name}</h2>
            <p className="hint meta-num">{t('publicRead.episodeCount', { n: book.episode_count })} · {formatWanChars(book.total_chars, lang, 2).text}</p>
          </Link>
        ))}
        {books.length === 0 && <p className="panel-wash p-8 text-center hint">{t('publicRead.noPublicBooks')}</p>}
      </section>
    </main>
  );
}

import Link from 'next/link';
import { listPublicBooks } from '@/lib/repos/publications';

export const dynamic = 'force-dynamic';

export default async function PublicReadHome() {
  const books = await listPublicBooks();
  return (
    <main className="reader-public-shell">
      <header className="reader-hero">
        <p className="label" style={{ color: 'var(--bronze)' }}>文樞公開連載</p>
        <h1 className="h-display reader-hero-title">閱讀站</h1>
        <p className="reader-hero-copy">這裡只陳列作者已發佈的凍結快照。寫作台草稿、設定卡與提案不會出現在公開端。</p>
      </header>
      <section className="reader-shelf" aria-label="公開作品">
        {books.map((book) => (
          <Link href={`/read/${book.id}`} key={book.id} className="reader-book-card">
            <span className="reader-book-spine" />
            <span className="label">連載中</span>
            <h2>{book.name}</h2>
            <p className="hint meta-num">{book.episode_count} 話 · {(book.total_chars / 10000).toFixed(2)} 萬字</p>
          </Link>
        ))}
        {books.length === 0 && <p className="panel-wash p-8 text-center hint">目前尚無公開作品。</p>}
      </section>
    </main>
  );
}

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { isAuthed } from '@/lib/auth';
import ModelSettings from '@/components/model-settings';

export const dynamic = 'force-dynamic';

export default async function Settings() {
  const h = await headers();
  if (!isAuthed(new Request('http://x/', { headers: { cookie: h.get('cookie') ?? '' } }))) redirect('/login');
  return (
    <main className="max-w-xl mx-auto p-8">
      <div className="mb-6">
        <Link href="/projects" className="hint">← 回書庫</Link>
        <h1 className="h-display text-3xl mt-2">後台設定</h1>
      </div>
      <section className="panel p-6">
        <h2 className="label text-base mb-4">AI 模型</h2>
        <ModelSettings />
      </section>
    </main>
  );
}

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { isAuthed } from '@/lib/auth';
import WizardForm from '@/components/wizard-form';

export const dynamic = 'force-dynamic';

export default async function NewProject() {
  const h = await headers();
  if (!isAuthed(new Request('http://x/', { headers: { cookie: h.get('cookie') ?? '' } }))) redirect('/login');
  return (
    <main className="max-w-xl mx-auto px-6 py-10">
      <div className="mb-6">
        <Link href="/projects" className="hint">← 回書庫</Link>
        <h1 className="h-display text-3xl mt-2">開新書 · 篇幅計畫</h1>
        <p className="hint mt-1">先定規模，排綱與生成都吃這裡的配額</p>
      </div>
      <section className="panel p-6">
        <WizardForm />
      </section>
    </main>
  );
}

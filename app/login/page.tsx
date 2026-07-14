'use client';
import { useState } from 'react';
import { isCompositionEnter } from '@/lib/ime';
import { useT } from '@/lib/i18n';

export default function Login() {
  const t = useT();
  const [token, setToken] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function go() {
    if (!token || busy) return;
    setBusy(true);
    const r = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    setBusy(false);
    if (r.ok) location.href = '/projects';
    else setErr(t('login.wrongToken'));
  }

  return (
    <main className="min-h-screen grid place-items-center px-4">
      <div className="panel w-full max-w-sm p-8" style={{ boxShadow: 'var(--shadow-lg)' }}>
        <h1 className="h-display text-4xl mb-1">{t('login.brand')}</h1>
        <p className="hint mb-6">{t('login.subtitle')}</p>
        <input
          type="password"
          className="input w-full mb-3"
          value={token}
          onChange={(e) => { setToken(e.target.value); setErr(''); }}
          onKeyDown={(e) => e.key === 'Enter' && !isCompositionEnter(e) && go()}
          autoFocus
          placeholder="STORY_APP_TOKEN"
          aria-label={t('login.tokenAriaLabel')}
        />
        {err && <p className="hint mb-3" style={{ color: 'var(--danger)' }}>{err}</p>}
        <button className="btn-primary w-full" onClick={go} disabled={!token || busy}>
          {busy ? t('login.verifying') : t('login.loginButton')}
        </button>
      </div>
    </main>
  );
}

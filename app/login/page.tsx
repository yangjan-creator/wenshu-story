'use client';
import { useState } from 'react';
import { isCompositionEnter } from '@/lib/ime';

export default function Login() {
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
    else setErr('權杖不對，再試一次');
  }

  return (
    <main className="min-h-screen grid place-items-center px-4">
      <div className="panel w-full max-w-sm p-8" style={{ boxShadow: 'var(--shadow-lg)' }}>
        <h1 className="h-display text-4xl mb-1">文樞</h1>
        <p className="hint mb-6">多故事小說寫作台 · 輸入權杖進入</p>
        <input
          type="password"
          className="input w-full mb-3"
          value={token}
          onChange={(e) => { setToken(e.target.value); setErr(''); }}
          onKeyDown={(e) => e.key === 'Enter' && !isCompositionEnter(e) && go()}
          autoFocus
          placeholder="STORY_APP_TOKEN"
          aria-label="登入權杖"
        />
        {err && <p className="hint mb-3" style={{ color: 'var(--danger)' }}>{err}</p>}
        <button className="btn-primary w-full" onClick={go} disabled={!token || busy}>
          {busy ? '驗證中…' : '登入'}
        </button>
      </div>
    </main>
  );
}

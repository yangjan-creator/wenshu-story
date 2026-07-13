import { describe, it, expect } from 'vitest';
import { isAuthed, sessionValue } from '@/lib/auth';

// STORY_APP_TOKEN=dev-token 由 vitest.config.ts test.env 設定

describe('auth（SPEC Y-1：Bearer 或 cookie 皆可）', () => {
  it('Bearer 對 token 過', () => {
    const req = new Request('http://x/api/projects', { headers: { authorization: 'Bearer dev-token' } });
    expect(isAuthed(req)).toBe(true);
  });

  it('cookie 帶 session 雜湊過', () => {
    const req = new Request('http://x/', { headers: { cookie: `story_session=${sessionValue()}` } });
    expect(isAuthed(req)).toBe(true);
  });

  it('沒帶或帶錯＝拒', () => {
    expect(isAuthed(new Request('http://x/'))).toBe(false);
    expect(isAuthed(new Request('http://x/', { headers: { authorization: 'Bearer wrong' } }))).toBe(false);
  });

  it('STORY_AUTH_OPEN=1 → 免登入直進（老爹 2026-07-12 拍；關掉 env 即恢復登入牆）', () => {
    process.env.STORY_AUTH_OPEN = '1';
    expect(isAuthed(new Request('http://x/'))).toBe(true);
    delete process.env.STORY_AUTH_OPEN;
    expect(isAuthed(new Request('http://x/'))).toBe(false);
  });

  it('登入 route：對 token 發 cookie、錯 token 401', async () => {
    const { POST } = await import('@/app/api/auth/login/route');
    const ok = await POST(new Request('http://x/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'dev-token' }),
    }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('set-cookie')).toContain(`story_session=${sessionValue()}`);
    expect(ok.headers.get('set-cookie')).toContain('HttpOnly');

    const bad = await POST(new Request('http://x/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'nope' }),
    }));
    expect(bad.status).toBe(401);
  });
});

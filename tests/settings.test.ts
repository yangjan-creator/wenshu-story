import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { pool } from '@/lib/db';
import { getModels } from '@/lib/repos/settings';

beforeAll(() => {
  execSync('node scripts/migrate.mjs');
});

const H = { 'content-type': 'application/json', authorization: 'Bearer dev-token' };

describe('模型後台選擇（settings.models > env 預設）', () => {
  it('未設定時吃 env/內建預設', async () => {
    await pool.query(`delete from settings where key='models'`);
    const m = await getModels();
    expect(m.main).toBeTruthy();
    expect(m.lite).toBeTruthy();
    expect(m.checker).toBeTruthy(); // SPEC_原子事實治理 §5：checker 預設同 lite
  });

  it('PATCH 後台選模型 → GET 讀回、蓋過預設；checker 未帶時預設吃 lite', async () => {
    const { PATCH, GET } = await import('@/app/api/settings/models/route');
    const res = await PATCH(
      new Request('http://x/api/settings/models', {
        method: 'PATCH',
        headers: H,
        body: JSON.stringify({ main: 'gemini-3.5-pro', lite: 'gemini-2.5-flash-lite' }),
      }),
    );
    expect(res.status).toBe(200);
    const got = await (await GET(new Request('http://x/api/settings/models', { headers: H }))).json();
    expect(got.data).toEqual({ main: 'gemini-3.5-pro', lite: 'gemini-2.5-flash-lite', checker: 'gemini-2.5-flash-lite' });
  });

  it('checker 可獨立覆寫，不吃 lite', async () => {
    const { PATCH, GET } = await import('@/app/api/settings/models/route');
    await PATCH(
      new Request('http://x/api/settings/models', {
        method: 'PATCH', headers: H,
        body: JSON.stringify({ main: 'gemini-3.5-pro', lite: 'gemini-2.5-flash-lite', checker: 'gemini-2.5-flash' }),
      }),
    );
    const got = await (await GET(new Request('http://x/api/settings/models', { headers: H }))).json();
    expect(got.data.checker).toBe('gemini-2.5-flash');
  });

  it('缺欄/多欄 → 400（strict）', async () => {
    const { PATCH } = await import('@/app/api/settings/models/route');
    const res = await PATCH(
      new Request('http://x/api/settings/models', { method: 'PATCH', headers: H, body: JSON.stringify({ main: 'x', extra: 1 }) }),
    );
    expect(res.status).toBe(400);
  });

  it('未帶 token → 401', async () => {
    const { GET } = await import('@/app/api/settings/models/route');
    expect((await GET(new Request('http://x/api/settings/models'))).status).toBe(401);
  });
});

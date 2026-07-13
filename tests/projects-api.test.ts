import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';

beforeAll(() => {
  execSync('node scripts/migrate.mjs');
});

const H = { 'content-type': 'application/json', authorization: 'Bearer dev-token' };

describe('projects API', () => {
  it('未帶 token → 401', async () => {
    const { GET } = await import('@/app/api/projects/route');
    const res = await GET(new Request('http://x/api/projects'));
    expect(res.status).toBe(401);
  });

  it('POST 建專案（含篇幅計畫）→ 配額已反推 → GET 列表看得到', async () => {
    const { POST, GET } = await import('@/app/api/projects/route');
    const res = await POST(
      new Request('http://x/api/projects', {
        method: 'POST',
        headers: H,
        body: JSON.stringify({
          name: 'API書',
          lengthPlan: {
            targetWords: 1_000_000,
            wordsPerChapter: [2500, 3000],
            beatsPerChapter: [2, 3],
            volumes: [{ title: '上', share: 0.5 }, { title: '下', share: 0.5 }],
          },
        }),
      }),
    );
    expect(res.status).toBe(201);
    const created = await res.json();
    expect(created.data.params.length_plan.chaptersNeeded).toBe(364); // 建立時已反推配額
    const list = await (await GET(new Request('http://x/api/projects', { headers: H }))).json();
    expect(list.data.some((p: any) => p.id === created.data.id)).toBe(true);
  });

  it('lengthPlan 缺欄/型別錯 → 400（zod strict）', async () => {
    const { POST } = await import('@/app/api/projects/route');
    const res = await POST(
      new Request('http://x/api/projects', {
        method: 'POST',
        headers: H,
        body: JSON.stringify({ name: '壞書', lengthPlan: { targetWords: 'not-a-number' } }),
      }),
    );
    expect(res.status).toBe(400);
  });

  it('單專案 GET/PATCH/DELETE(封存)', async () => {
    const { POST } = await import('@/app/api/projects/route');
    const { GET, PATCH, DELETE } = await import('@/app/api/projects/[id]/route');
    const created = await (
      await POST(new Request('http://x/api/projects', { method: 'POST', headers: H, body: JSON.stringify({ name: '單本' }) }))
    ).json();
    const id = created.data.id;
    const ctx = { params: Promise.resolve({ id }) };

    expect((await GET(new Request('http://x/p', { headers: H }), ctx)).status).toBe(200);
    const patched = await (
      await PATCH(new Request('http://x/p', { method: 'PATCH', headers: H, body: JSON.stringify({ name: '單本改' }) }), ctx)
    ).json();
    expect(patched.data.name).toBe('單本改');
    expect((await DELETE(new Request('http://x/p', { method: 'DELETE', headers: H }), ctx)).status).toBe(204);
    const after = await (await GET(new Request('http://x/p', { headers: H }), ctx)).json();
    expect(after.data.status).toBe('archived');
  });
});

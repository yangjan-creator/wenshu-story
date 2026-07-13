import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createProject } from '@/lib/repos/projects';
import { createChapter, patchChapter, archiveChapter, getChapter, listChapters } from '@/lib/repos/chapters';
import { createVolume } from '@/lib/repos/structure';
import { draftBeat } from '@/lib/modes/draft-beat';
import type { GenFn } from '@/lib/gemini';

const H = { 'content-type': 'application/json', authorization: 'Bearer dev-token' };
const fakeGen: GenFn = async () => ({ text: '固定生成內容，供 gen_calls 稽核測試用。' });

let pid: string;
beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: 'API Gap 測試書' })).id;
});

describe('Gap 1：章節封存復原', () => {
  it('封存章預設清單排除；status=archived 看得到；unarchive 後回 draft 且回預設清單', async () => {
    const ch = await createChapter({ projectId: pid, title: '待封存章' });
    await archiveChapter(ch.id);
    expect((await listChapters(pid)).some((c) => c.id === ch.id)).toBe(false);
    expect((await listChapters(pid, 'archived')).some((c) => c.id === ch.id)).toBe(true);

    const { POST } = await import('@/app/api/chapters/[id]/unarchive/route');
    const res = await POST(new Request('http://x/u', { method: 'POST', headers: H }), {
      params: Promise.resolve({ id: ch.id }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.status).toBe('draft');

    expect((await listChapters(pid)).some((c) => c.id === ch.id)).toBe(true);
    expect((await listChapters(pid, 'archived')).some((c) => c.id === ch.id)).toBe(false);

    // GET /api/projects/[id]/chapters?status=archived 路由端也接得到
    const { GET: listRoute } = await import('@/app/api/projects/[id]/chapters/route');
    const ch2 = await createChapter({ projectId: pid, title: '另一封存章' });
    await archiveChapter(ch2.id);
    const listRes = await listRoute(new Request('http://x/c?status=archived', { headers: H }), {
      params: Promise.resolve({ id: pid }),
    });
    const listBody = await listRes.json();
    expect(listBody.data.some((c: any) => c.id === ch2.id)).toBe(true);
  });

  it('不是封存狀態時 unarchive 回 404（不是半復原狀態）', async () => {
    const ch = await createChapter({ projectId: pid, title: '一般章' });
    const { POST } = await import('@/app/api/chapters/[id]/unarchive/route');
    const res = await POST(new Request('http://x/u', { method: 'POST', headers: H }), {
      params: Promise.resolve({ id: ch.id }),
    });
    expect(res.status).toBe(404);
  });
});

describe('Gap 2：匯出', () => {
  it('format=md 含卷標題/章標題/正文；format=json 含 cards/chapters；壞/缺 format → 400', async () => {
    const p = (await createProject({ name: '匯出測試書' })).id;
    const vol = await createVolume({ projectId: p, title: '卷一' });
    const c1 = await createChapter({ projectId: p, volumeId: vol.id, title: '起章' });
    await patchChapter(c1.id, c1.version, { outlineMd: '開場鋪陳', bodyMd: '天光乍破。' });
    const c2 = await createChapter({ projectId: p, volumeId: vol.id, title: '承章' });
    await patchChapter(c2.id, c2.version, { bodyMd: '風雨欲來。' });

    const { GET } = await import('@/app/api/projects/[id]/export/route');
    const ctx = { params: Promise.resolve({ id: p }) };

    const badRes = await GET(new Request('http://x/e', { headers: H }), ctx);
    expect(badRes.status).toBe(400);
    const badRes2 = await GET(new Request('http://x/e?format=xml', { headers: H }), ctx);
    expect(badRes2.status).toBe(400);

    const mdRes = await GET(new Request('http://x/e?format=md', { headers: H }), ctx);
    expect(mdRes.status).toBe(200);
    expect(mdRes.headers.get('content-type')).toContain('text/markdown');
    expect(mdRes.headers.get('content-disposition')).toContain('attachment');
    const md = await mdRes.text();
    expect(md).toContain('# 匯出測試書');
    expect(md).toContain('## 卷一');
    expect(md).toContain('### 第1章 起章');
    expect(md).toContain('> 大綱：開場鋪陳');
    expect(md).toContain('天光乍破。');
    expect(md).toContain('### 第2章 承章');
    expect(md).toContain('風雨欲來。');

    const jsonRes = await GET(new Request('http://x/e?format=json', { headers: H }), ctx);
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get('content-type')).toContain('application/json');
    const backup = await jsonRes.json();
    expect(backup.project.id).toBe(p);
    expect(backup.chapters.length).toBe(2);
    expect(Array.isArray(backup.cards)).toBe(true);
    expect(Array.isArray(backup.volumes)).toBe(true);
    expect(Array.isArray(backup.foreshadows)).toBe(true);
  });
});

describe('Gap 3：PROMPT 稽核軌跡', () => {
  it('生成後 gen_calls 存 system/user；列表端點不帶 prompt，詳情端點帶完整 prompt', async () => {
    const ch = await createChapter({ projectId: pid, title: '稽核章' });
    await patchChapter(ch.id, ch.version, { beats: [{ no: 1, summary: '第一拍' }] });
    const chNow = (await getChapter(ch.id))!;
    const r = await draftBeat({ chapter: chNow, beatNo: 1, gen: fakeGen });
    expect(r.ok).toBe(true);

    const { GET: listGet } = await import('@/app/api/projects/[id]/gen-calls/route');
    const listRes = await listGet(new Request('http://x/g?limit=20', { headers: H }), {
      params: Promise.resolve({ id: pid }),
    });
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()).data;
    expect(listData.length).toBeGreaterThan(0);
    const row = listData[0];
    expect(row.meta.system).toBeUndefined();
    expect(row.meta.user).toBeUndefined();

    const { GET: detailGet } = await import('@/app/api/gen-calls/[id]/route');
    const detailRes = await detailGet(new Request(`http://x/g/${row.id}`, { headers: H }), {
      params: Promise.resolve({ id: row.id }),
    });
    expect(detailRes.status).toBe(200);
    const detailData = (await detailRes.json()).data;
    expect(typeof detailData.meta.system).toBe('string');
    expect(detailData.meta.system.length).toBeGreaterThan(0);
    expect(typeof detailData.meta.user).toBe('string');
  });
});

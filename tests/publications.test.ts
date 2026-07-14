import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createProject } from '@/lib/repos/projects';
import { createChapter, patchChapter } from '@/lib/repos/chapters';
import { buildPublishPreview, listProjectPublications } from '@/lib/repos/publications';

const H = { 'content-type': 'application/json', authorization: 'Bearer dev-token' };

function para(ch: string, n: number) {
  return ch.repeat(n);
}

async function makeBook(name: string) {
  const project = await createProject({ name });
  const c1 = await createChapter({ projectId: project.id, title: '青銅門' });
  const c2 = await createChapter({ projectId: project.id, title: '雨夜燈' });
  const r1 = await patchChapter(c1.id, c1.version, {
    bodyMd: [para('甲', 1700), para('乙', 1700)].join('\n\n'),
  });
  expect(r1.ok).toBe(true);
  const r2 = await patchChapter(c2.id, c2.version, {
    bodyMd: [para('丙', 1700), para('丁', 1700)].join('\n\n'),
  });
  expect(r2.ok).toBe(true);
  return { project, chapters: [c1, c2] };
}

beforeAll(() => {
  execSync('node scripts/migrate.mjs');
});

describe('publications repo / API（公開閱讀 Slice A）', () => {
  it('publish-preview 以 read-slices 切出建議話，不落庫', async () => {
    const { project } = await makeBook('預覽書');
    const preview = await buildPublishPreview(project.id);
    expect(preview.length).toBeGreaterThan(0);
    expect(preview[0].episode_no).toBe(1);
    expect(preview[0].title).toContain('第 1 話');
    expect(preview[0].source_chapter_ids.length).toBeGreaterThan(0);
    expect(await listProjectPublications(project.id)).toEqual([]);
  });

  it('作者端 preview/publish/publications 需認證；重發同 episode_no 覆蓋快照', async () => {
    const { project } = await makeBook('發佈書');
    const { POST: previewPost } = await import('@/app/api/projects/[id]/publish-preview/route');
    const { POST: publishPost } = await import('@/app/api/projects/[id]/publish/route');
    const { GET: listGet } = await import('@/app/api/projects/[id]/publications/route');
    const ctx = { params: Promise.resolve({ id: project.id }) };

    expect((await previewPost(new Request('http://x/api/projects/p/publish-preview', { method: 'POST' }), ctx)).status).toBe(401);

    const previewRes = await previewPost(new Request('http://x/api/projects/p/publish-preview', { method: 'POST', headers: H }), ctx);
    expect(previewRes.status).toBe(200);
    const episodes = (await previewRes.json()).data.episodes;
    const publishRes = await publishPost(
      new Request('http://x/api/projects/p/publish', {
        method: 'POST',
        headers: H,
        body: JSON.stringify({ episodes: [episodes[0]] }),
      }),
      ctx,
    );
    expect(publishRes.status).toBe(200);
    let list = (await (await listGet(new Request('http://x/api/projects/p/publications', { headers: H }), ctx)).json()).data;
    expect(list).toHaveLength(1);
    expect(list[0].body_md).toBe(episodes[0].body_md);

    const replacement = { ...episodes[0], title: '重新發佈標題', body_md: '這是重發後的凍結正文。' };
    const republishRes = await publishPost(
      new Request('http://x/api/projects/p/publish', {
        method: 'POST',
        headers: H,
        body: JSON.stringify({ episodes: [replacement] }),
      }),
      ctx,
    );
    expect(republishRes.status).toBe(200);
    list = (await (await listGet(new Request('http://x/api/projects/p/publications', { headers: H }), ctx)).json()).data;
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe('重新發佈標題');
    expect(list[0].body_md).toBe('這是重發後的凍結正文。');
  });

  it('公開 API 免登入且只吐 publications；未發佈專案 404，不外洩章草稿', async () => {
    const { project: draftProject } = await makeBook('未公開書');
    const { project: publicProject } = await makeBook('公開書');
    const episodes = await buildPublishPreview(publicProject.id);
    const { POST: publishPost } = await import('@/app/api/projects/[id]/publish/route');
    await publishPost(
      new Request('http://x/api/projects/p/publish', {
        method: 'POST',
        headers: H,
        body: JSON.stringify({ episodes: [{ ...episodes[0], body_md: '公開快照正文' }] }),
      }),
      { params: Promise.resolve({ id: publicProject.id }) },
    );

    const { GET: booksGet } = await import('@/app/api/public/books/route');
    const books = (await (await booksGet()).json()).data;
    expect(books.some((b: any) => b.id === publicProject.id)).toBe(true);
    expect(books.some((b: any) => b.id === draftProject.id)).toBe(false);

    const { GET: bookGet } = await import('@/app/api/public/books/[id]/route');
    const draftRes = await bookGet(new Request('http://x/api/public/books/draft'), {
      params: Promise.resolve({ id: draftProject.id }),
    });
    expect(draftRes.status).toBe(404);

    const publicRes = await bookGet(new Request('http://x/api/public/books/public'), {
      params: Promise.resolve({ id: publicProject.id }),
    });
    expect(publicRes.status).toBe(200);
    const publicBody = (await publicRes.json()).data;
    expect(JSON.stringify(publicBody)).not.toContain('甲甲甲甲甲甲甲甲甲甲');
    expect(JSON.stringify(publicBody)).not.toContain('公開快照正文'); // 書頁清單不帶正文，正文只在 episode 端點給

    const { GET: episodeGet } = await import('@/app/api/public/books/[id]/episodes/[no]/route');
    const epRes = await episodeGet(new Request('http://x/api/public/books/public/episodes/1'), {
      params: Promise.resolve({ id: publicProject.id, no: '1' }),
    });
    const ep = (await epRes.json()).data;
    expect(ep.episode.body_md).toBe('公開快照正文');
    expect(ep.prev_episode_no).toBeNull();
  });

  it('公開 episode 路徑壞 UUID / 壞話號回 400', async () => {
    const { GET } = await import('@/app/api/public/books/[id]/episodes/[no]/route');
    expect((await GET(new Request('http://x'), { params: Promise.resolve({ id: 'bad', no: '1' }) })).status).toBe(400);
    expect(
      (await GET(new Request('http://x'), {
        params: Promise.resolve({ id: '00000000-0000-0000-0000-000000000000', no: 'abc' }),
      })).status,
    ).toBe(400);
  });
});

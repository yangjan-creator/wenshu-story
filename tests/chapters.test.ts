import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createProject } from '@/lib/repos/projects';
import { createVolume, listVolumes, deleteVolume } from '@/lib/repos/structure';
import {
  createChapter, insertChapterAfter, listChapters, patchChapter, archiveChapter, reorderChapter,
} from '@/lib/repos/chapters';
import { pool } from '@/lib/db';

const H = { 'content-type': 'application/json', authorization: 'Bearer dev-token' };

let pid: string;
beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: '結構測試書' })).id;
});

describe('章節結構（S-1/2/3/5/7 + API-2 樂觀鎖）', () => {
  it('🔴 插章不重編號：顯示號自動位移、ID 不動', async () => {
    const c1 = await createChapter({ projectId: pid, title: '離宮' });
    const c2 = await createChapter({ projectId: pid, title: '難民營' });
    const c3 = await createChapter({ projectId: pid, title: '妖鋒' });
    // 在 c1、c2 之間插一章
    const inserted = (await insertChapterAfter(c1.id, '補：赤瑤暗線'))!;
    const list = await listChapters(pid);
    expect(list.map((c) => c.title)).toEqual(['離宮', '補：赤瑤暗線', '難民營', '妖鋒']);
    expect(list.map((c) => c.display_no)).toEqual([1, 2, 3, 4]);
    // 原第 2 章（難民營）顯示號位移成 3，但 ID 沒變
    expect(list[2].id).toBe(c2.id);
    expect(list[3].id).toBe(c3.id);
    expect(list[1].id).toBe(inserted.id);
  });

  it('🔴 樂觀鎖：兩人帶同 baseVersion 改同章 → 後到 conflict＋回最新內容', async () => {
    const c = await createChapter({ projectId: pid, title: '搶改章' });
    const r1 = await patchChapter(c.id, c.version, { outlineMd: '甲的大綱' });
    expect(r1.ok).toBe(true);
    const r2 = await patchChapter(c.id, c.version, { outlineMd: '乙的大綱' }); // 同一個舊 baseVersion
    expect(r2.ok).toBe(false);
    if (!r2.ok) {
      expect(r2.reason).toBe('conflict');
      expect(r2.current!.outline_md).toBe('甲的大綱'); // 回最新內容供合併
    }
  });

  it('beats 存 jsonb＋正文變動存 revisions 快照', async () => {
    const c = await createChapter({ projectId: pid, title: '拍章' });
    const beats = [
      { no: 1, summary: '天降異相', scene: '皇都' },
      { no: 2, summary: '鬼谷子占鏡', tags: ['#伏筆'] },
    ];
    const r1 = await patchChapter(c.id, c.version, { beats });
    expect(r1.ok && r1.chapter.beats.length === 2).toBe(true);
    // 正文第一次寫入 → 舊正文（空）快照一筆
    const r2 = await patchChapter(c.id, (r1 as any).chapter.version, { bodyMd: '天崩了一角……' });
    expect(r2.ok).toBe(true);
  });

  it('final 鎖：定稿章拒改，解鎖後可改（S-7）', async () => {
    const c = await createChapter({ projectId: pid, title: '定稿章' });
    const r1 = await patchChapter(c.id, c.version, { status: 'final' });
    expect(r1.ok).toBe(true);
    const locked = await patchChapter(c.id, (r1 as any).chapter.version, { title: '偷改' });
    expect(!locked.ok && (locked as any).reason === 'final_locked').toBe(true);
    const unlock = await patchChapter(c.id, (r1 as any).chapter.version, { status: 'revising' });
    expect(unlock.ok).toBe(true);
    const now = await patchChapter(c.id, (unlock as any).chapter.version, { title: '正常改' });
    expect(now.ok).toBe(true);
  });

  it('拖排＋封存退出清單', async () => {
    const p2 = (await createProject({ name: '排序書' })).id;
    const a = await createChapter({ projectId: p2, title: 'A' });
    const b = await createChapter({ projectId: p2, title: 'B' });
    const c = await createChapter({ projectId: p2, title: 'C' });
    await reorderChapter(c.id, null); // C 移最前
    expect((await listChapters(p2)).map((x) => x.title)).toEqual(['C', 'A', 'B']);
    await archiveChapter(b.id);
    expect((await listChapters(p2)).map((x) => x.title)).toEqual(['C', 'A']);
  });

  it('卷：有章掛著不准刪', async () => {
    const v = await createVolume({ projectId: pid, title: '第一幕' });
    const c = await createChapter({ projectId: pid, volumeId: v.id, title: '掛卷章' });
    expect(await deleteVolume(v.id)).toBe(false);
    await patchChapter(c.id, c.version, { volumeId: null });
    expect(await deleteVolume(v.id)).toBe(true);
    expect((await listVolumes(pid)).some((x) => x.id === v.id)).toBe(false);
  });
});

// 修訂快照修正（004）：舊版只在 body_md 變動時存快照——beats/outline/title 改版完全無歷史可還原，
// 真事故：一章 beats 連改 5 版，revisions 一筆都沒有。修法＝任何有效欄位變動都存整章快照。
describe('修訂快照修正（004）：任何有效欄位變動都存整章快照，可全章還原', () => {
  const H = { 'content-type': 'application/json', authorization: 'Bearer dev-token' };

  it('beats-only patch → 存 snapshot.beats（變動前）＋還原後 beats 回來、還原本身又生一筆歷史', async () => {
    const c = await createChapter({ projectId: pid, title: '快照章' });
    const beatsA = [{ no: 1, summary: '第一版拍', scene: '洞府' }];
    const r1 = await patchChapter(c.id, c.version, { beats: beatsA });
    expect(r1.ok).toBe(true);
    const countAfterFirst = (
      await pool.query(`select count(*)::int as n from revisions where chapter_id=$1`, [c.id])
    ).rows[0].n;

    const beatsB = [{ no: 1, summary: '改過的拍', scene: '洞府' }, { no: 2, summary: '新增拍' }];
    const r2 = await patchChapter(c.id, (r1 as any).chapter.version, { beats: beatsB });
    expect(r2.ok).toBe(true);

    const latestRev = (
      await pool.query(`select id, snapshot from revisions where chapter_id=$1 order by at desc limit 1`, [c.id])
    ).rows[0];
    expect(latestRev.snapshot.beats).toEqual(beatsA); // 快照的是變動「前」的 beats，不是 body

    const { POST } = await import('@/app/api/revisions/[id]/restore/route');
    const res = await POST(
      new Request(`http://x/api/revisions/${latestRev.id}/restore`, { method: 'POST', headers: H }),
      { params: Promise.resolve({ id: latestRev.id }) },
    );
    expect(res.status).toBeLessThan(300);
    const after = await pool.query(`select beats from chapters where id=$1`, [c.id]);
    expect(after.rows[0].beats).toEqual(beatsA); // 全章還原＝beats 也回來，不是只有 body

    const countAfterRestore = (
      await pool.query(`select count(*)::int as n from revisions where chapter_id=$1`, [c.id])
    ).rows[0].n;
    expect(countAfterRestore).toBe(countAfterFirst + 2); // 第二次 patch 一筆 + 還原動作自己再一筆（歷史雙向保留）
  });

  it('title-only patch → 存整章快照', async () => {
    const c = await createChapter({ projectId: pid, title: '舊標題' });
    const r1 = await patchChapter(c.id, c.version, { title: '新標題' });
    expect(r1.ok).toBe(true);
    const rev = (
      await pool.query(`select snapshot from revisions where chapter_id=$1 order by at desc limit 1`, [c.id])
    ).rows[0];
    expect(rev.snapshot.title).toBe('舊標題');
  });

  it('無實質變動的 patch 不洗版本、不生新歷史（防 autosave blur 洗版本歷史）', async () => {
    const c = await createChapter({ projectId: pid, title: '空拍章' });
    const countBefore = (
      await pool.query(`select count(*)::int as n from revisions where chapter_id=$1`, [c.id])
    ).rows[0].n;
    const r1 = await patchChapter(c.id, c.version, { title: c.title });
    expect(r1.ok).toBe(true);
    expect((r1 as any).chapter.version).toBe(c.version); // 版本沒動
    const countAfter = (
      await pool.query(`select count(*)::int as n from revisions where chapter_id=$1`, [c.id])
    ).rows[0].n;
    expect(countAfter).toBe(countBefore);
  });

  it('舊資料（snapshot=null）還原仍只還原正文（back-compat）', async () => {
    const c = await createChapter({ projectId: pid, title: '舊格式章' });
    const r1 = await patchChapter(c.id, c.version, { bodyMd: '舊正文' });
    expect(r1.ok).toBe(true);
    // 這筆 patch 存的快照＝變動前狀態（body='舊正文', title='舊格式章'）——把它模擬成 004 之前的舊資料
    await patchChapter(c.id, (r1 as any).chapter.version, { bodyMd: '新正文', title: '再改一次標題' });
    const legacy = await pool.query(
      `select id from revisions where chapter_id=$1 order by at desc limit 1`, [c.id],
    );
    const revId = legacy.rows[0].id;
    await pool.query(`update revisions set snapshot=null where id=$1`, [revId]);

    const { POST } = await import('@/app/api/revisions/[id]/restore/route');
    const res = await POST(
      new Request(`http://x/api/revisions/${revId}/restore`, { method: 'POST', headers: H }),
      { params: Promise.resolve({ id: revId }) },
    );
    expect(res.status).toBeLessThan(300);
    const after = await pool.query(`select body_md, title from chapters where id=$1`, [c.id]);
    expect(after.rows[0].body_md).toBe('舊正文'); // 正文還原
    expect(after.rows[0].title).toBe('再改一次標題'); // 舊格式只還原正文，標題不動
  });
});

// Plan 09 B：版本對比取單筆全文——列表端點只給 preview，這條給 writer 頁挑兩版比對時各拉一筆全文。
describe('GET /api/revisions/[id]：取單筆全文供版本對比', () => {
  it('回完整 snapshot／snapshot_body；不存在回 404；壞 UUID 回 400', async () => {
    const c = await createChapter({ projectId: pid, title: '對比章' });
    const r1 = await patchChapter(c.id, c.version, { bodyMd: '第一版正文' });
    expect(r1.ok).toBe(true);
    const rev = (
      await pool.query(`select id from revisions where chapter_id=$1 order by at desc limit 1`, [c.id])
    ).rows[0];

    const { GET } = await import('@/app/api/revisions/[id]/route');
    const res = await GET(new Request(`http://x/api/revisions/${rev.id}`, { headers: H }), {
      params: Promise.resolve({ id: rev.id }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()).data;
    expect(body.id).toBe(rev.id);
    expect(body.snapshot.body_md).toBe(''); // 快照的是變動「前」的正文（空）

    const notFoundRes = await GET(new Request('http://x/api/revisions/00000000-0000-0000-0000-000000000000', { headers: H }), {
      params: Promise.resolve({ id: '00000000-0000-0000-0000-000000000000' }),
    });
    expect(notFoundRes.status).toBe(404);

    const badRes = await GET(new Request('http://x/api/revisions/not-a-uuid', { headers: H }), {
      params: Promise.resolve({ id: 'not-a-uuid' }),
    });
    expect(badRes.status).toBe(400);
  });
});

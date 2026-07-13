import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { pool } from '@/lib/db';
import { getChapter, patchChapter } from '@/lib/repos/chapters';

// E-6 還原：取任一版快照「另存新版」——歷史永不被改寫。
// snapshot 存在＝整章還原（title/outline/beats/body，不含 status/volume——還原不該順手把章拖去封存或搬卷）；
// snapshot 為 null＝舊資料（004 之前），退回只還原正文（back-compat）。
type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const rev = (await pool.query(`select * from revisions where id=$1`, [id])).rows[0];
  if (!rev) return notFound('版本');
  const ch = await getChapter(rev.chapter_id);
  if (!ch) return notFound('章');
  const patch = rev.snapshot
    ? { title: rev.snapshot.title, outlineMd: rev.snapshot.outline_md, beats: rev.snapshot.beats, bodyMd: rev.snapshot.body_md }
    : { bodyMd: rev.snapshot_body };
  const r = await patchChapter(ch.id, ch.version, patch, 'user');
  return r.ok
    ? Response.json({ data: { restored: true, newVersion: r.chapter.version } })
    : Response.json({ error: { code: 'RESTORE_FAILED', message: r.reason } }, { status: 409 });
}

import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { pool } from '@/lib/db';

// Plan 09 B：版本對比取單筆全文（含 snapshot/snapshot_body）——列表端點（../[id]/revisions）只給
// preview 不夠拼 diff，這條給 writer 頁挑兩版比對時各拉一筆全文。
type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const r = await pool.query(`select * from revisions where id=$1`, [id]);
  if (!r.rows[0]) return notFound('版本');
  return Response.json({ data: r.rows[0] });
}

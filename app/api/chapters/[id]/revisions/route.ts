import { guard } from '@/lib/auth';
import { uuidOr400 } from '@/lib/api-utils';
import { pool } from '@/lib/db';

// E-6 版本瀏覽器：版本列表（快照概要，不回全文——點單版再取）。
// scope='full'＝該筆有整章快照（004 之後，可還原 title/outline/beats/body）；'body'＝舊資料只能還原正文。
type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const r = await pool.query(
    `select id, author, kind, base_version, label, at, length(snapshot_body) as chars,
            left(snapshot_body, 80) as preview,
            case when snapshot is not null then 'full' else 'body' end as scope
     from revisions where chapter_id=$1 order by at desc limit 100`,
    [id],
  );
  return Response.json({ data: r.rows });
}

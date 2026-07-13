import { guard } from '@/lib/auth';
import { uuidOr400 } from '@/lib/api-utils';
import { reindexProject } from '@/lib/rag';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  try {
    return Response.json({ data: await reindexProject(id) });
  } catch (e: any) {
    // 錯誤明示不吞（R16）：embed 失敗原因直接回
    return Response.json({ error: { code: 'REINDEX_FAILED', message: String(e?.message ?? e) } }, { status: 502 });
  }
}

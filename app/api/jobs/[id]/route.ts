import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { getJob } from '@/lib/repos/jobs';

type Ctx = { params: Promise<{ id: string }> };

// 前端輪詢用（M1 簡版佇列本來是同步跑完才回，這條給未來非同步化留介面）。
export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const job = await getJob(id);
  if (!job) return notFound('工作');
  return Response.json({ data: job });
}

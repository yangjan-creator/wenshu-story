import { guard } from '@/lib/auth';
import { uuidOr400 } from '@/lib/api-utils';
import { listGenCalls } from '@/lib/repos/gen-calls';

type Ctx = { params: Promise<{ id: string }> };

// API Gap 3：近期生成紀錄（不含 prompt 大欄位），供先掃一輪再點進單筆看完整 prompt。
export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const limitParam = new URL(req.url).searchParams.get('limit');
  const limit = limitParam ? Math.min(Math.max(parseInt(limitParam, 10) || 20, 1), 100) : 20;
  return Response.json({ data: await listGenCalls(id, limit) });
}

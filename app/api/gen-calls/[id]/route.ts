import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { getGenCall } from '@/lib/repos/gen-calls';

type Ctx = { params: Promise<{ id: string }> };

// API Gap 3：單筆生成紀錄，meta 帶完整 system/user prompt——這是 prompt 稽核視圖。
export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const row = await getGenCall(id);
  return row ? Response.json({ data: row }) : notFound('生成紀錄');
}

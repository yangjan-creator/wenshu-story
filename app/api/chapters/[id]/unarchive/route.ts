import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { unarchiveChapter } from '@/lib/repos/chapters';

type Ctx = { params: Promise<{ id: string }> };

// API Gap 1：封存章復原——回 draft，version+1。找不到或不是封存狀態都算 not_found（沒有半復原狀態）。
export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const ch = await unarchiveChapter(id);
  return ch ? Response.json({ data: ch }) : notFound('封存章');
}

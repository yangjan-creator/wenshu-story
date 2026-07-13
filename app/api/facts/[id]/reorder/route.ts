import { guard } from '@/lib/auth';
import { ReorderFactSchema, badRequest } from '@/lib/contracts/cards';
import { reorderFact } from '@/lib/repos/facts';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const parsed = ReorderFactSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  const fact = await reorderFact((await ctx.params).id, parsed.data.afterFactId);
  return fact
    ? Response.json({ data: fact })
    : Response.json({ error: { code: 'BAD_ANCHOR', message: '排序錨不存在或不同卡' } }, { status: 400 });
}

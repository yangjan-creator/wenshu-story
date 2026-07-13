import { guard } from '@/lib/auth';
import { MoveFactSchema, badRequest } from '@/lib/contracts/cards';
import { moveFact } from '@/lib/repos/facts';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const parsed = MoveFactSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  const fact = await moveFact((await ctx.params).id, parsed.data.toCardId);
  return fact
    ? Response.json({ data: fact })
    : Response.json({ error: { code: 'NOT_FOUND', message: '事實條不存在' } }, { status: 404 });
}

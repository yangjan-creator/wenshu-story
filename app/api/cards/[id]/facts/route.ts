import { guard } from '@/lib/auth';
import { CreateFactSchema, badRequest } from '@/lib/contracts/cards';
import { addFact } from '@/lib/repos/facts';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const parsed = CreateFactSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  const fact = await addFact({ cardId: (await ctx.params).id, ...parsed.data });
  return Response.json({ data: fact }, { status: 201 });
}

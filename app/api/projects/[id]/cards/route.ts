import { guard } from '@/lib/auth';
import { CreateCardSchema, badRequest } from '@/lib/contracts/cards';
import { createCard, listCards } from '@/lib/repos/cards';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const u = new URL(req.url);
  const cards = await listCards(id, {
    type: u.searchParams.get('type') ?? undefined,
    q: u.searchParams.get('q') ?? undefined,
    status: u.searchParams.get('status') ?? undefined,
  });
  return Response.json({ data: cards });
}

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const parsed = CreateCardSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  const { id } = await ctx.params;
  const card = await createCard({ projectId: id, ...parsed.data });
  return Response.json({ data: card }, { status: 201 });
}

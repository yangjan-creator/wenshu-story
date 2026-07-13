import { guard } from '@/lib/auth';
import { PatchFactSchema, badRequest } from '@/lib/contracts/cards';
import { updateFact, archiveFact } from '@/lib/repos/facts';

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const parsed = PatchFactSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  const fact = await updateFact((await ctx.params).id, parsed.data);
  return fact
    ? Response.json({ data: fact })
    : Response.json({ error: { code: 'NOT_FOUND', message: '事實條不存在' } }, { status: 404 });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  await archiveFact((await ctx.params).id); // 封存留痕
  return new Response(null, { status: 204 });
}

import { guard } from '@/lib/auth';
import { PatchCardSchema, badRequest } from '@/lib/contracts/cards';
import { getCardWithFacts, updateCard, archiveCard } from '@/lib/repos/cards';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const card = await getCardWithFacts((await ctx.params).id);
  return card
    ? Response.json({ data: card })
    : Response.json({ error: { code: 'NOT_FOUND', message: '卡不存在' } }, { status: 404 });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const parsed = PatchCardSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  const card = await updateCard((await ctx.params).id, parsed.data);
  return card
    ? Response.json({ data: card })
    : Response.json({ error: { code: 'NOT_FOUND', message: '卡不存在' } }, { status: 404 });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  await archiveCard((await ctx.params).id); // 封存不刪除（§18.4）
  return new Response(null, { status: 204 });
}

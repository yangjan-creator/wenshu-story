import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { PatchForeshadowSchema, badRequest } from '@/lib/contracts/foreshadows';
import { updateForeshadow, archiveForeshadow } from '@/lib/repos/foreshadows';

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const parsed = PatchForeshadowSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  const fs = await updateForeshadow(id, parsed.data);
  return fs ? Response.json({ data: fs }) : notFound('伏筆');
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  await archiveForeshadow(id); // 封存不刪除（§18.4）
  return new Response(null, { status: 204 });
}

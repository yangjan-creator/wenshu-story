import { guard } from '@/lib/auth';
import { uuidOr400 } from '@/lib/api-utils';
import { AddRefSchema, RemoveRefSchema, badRequest } from '@/lib/contracts/foreshadows';
import { addRef, listRefsByForeshadow, removeRef } from '@/lib/repos/foreshadows';

type Ctx = { params: Promise<{ id: string }> };

// GET：帳本 UI 展開一列查該伏筆全部埋點/回收點（非 SPEC 條列端點，但帳本 UI 需要，範圍最小新增）。
export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const refs = await listRefsByForeshadow(id);
  return Response.json({ data: refs });
}

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const parsed = AddRefSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  const ref = await addRef({ foreshadowId: id, ...parsed.data });
  return Response.json({ data: ref }, { status: 201 });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const parsed = RemoveRefSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  await removeRef(id, parsed.data.chapterId, parsed.data.kind, parsed.data.beatNo);
  return new Response(null, { status: 204 });
}

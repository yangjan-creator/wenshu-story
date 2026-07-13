import { guard } from '@/lib/auth';
import { uuidOr400 } from '@/lib/api-utils';
import { CreateForeshadowSchema, badRequest } from '@/lib/contracts/foreshadows';
import { createForeshadow, listForeshadows } from '@/lib/repos/foreshadows';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const foreshadows = await listForeshadows(id);
  return Response.json({ data: foreshadows });
}

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const parsed = CreateForeshadowSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  const fs = await createForeshadow({ projectId: id, ...parsed.data });
  return Response.json({ data: fs }, { status: 201 });
}

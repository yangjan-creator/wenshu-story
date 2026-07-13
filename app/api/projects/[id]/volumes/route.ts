import { guard } from '@/lib/auth';
import { uuidOr400 } from '@/lib/api-utils';
import { CreateVolumeSchema } from '@/lib/contracts/chapters';
import { badRequest } from '@/lib/contracts/cards';
import { createVolume, listVolumes } from '@/lib/repos/structure';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  return Response.json({ data: await listVolumes(id) });
}

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const parsed = CreateVolumeSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  const v = await createVolume({ projectId: id, ...parsed.data });
  return Response.json({ data: v }, { status: 201 });
}

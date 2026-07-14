import { guard } from '@/lib/auth';
import { uuidOr400 } from '@/lib/api-utils';
import { buildPublishPreview } from '@/lib/repos/publications';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  return Response.json({ data: { episodes: await buildPublishPreview(id) } });
}

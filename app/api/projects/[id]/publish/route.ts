import { guard } from '@/lib/auth';
import { uuidOr400 } from '@/lib/api-utils';
import { PublishSchema, badRequest } from '@/lib/contracts/publications';
import { publishEpisodes } from '@/lib/repos/publications';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const parsed = PublishSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  return Response.json({ data: { episodes: await publishEpisodes(id, parsed.data.episodes) } });
}

import { guard } from '@/lib/auth';
import { uuidOr400 } from '@/lib/api-utils';
import { rejectProposal } from '@/lib/repos/proposals';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  await rejectProposal(id);
  return Response.json({ data: { rejected: true } });
}

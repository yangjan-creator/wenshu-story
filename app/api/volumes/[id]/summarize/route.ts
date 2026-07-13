import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { summarizeVolume } from '@/lib/modes/summarize-volume';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  try {
    const summary = await summarizeVolume({ volumeId: id });
    return Response.json({ data: { summary } });
  } catch (e: any) {
    if (e?.message === 'volume_not_found') return notFound('卷');
    return Response.json({ error: { code: 'SUMMARIZE_FAILED', message: String(e?.message ?? e).slice(0, 300) } }, { status: 502 });
  }
}

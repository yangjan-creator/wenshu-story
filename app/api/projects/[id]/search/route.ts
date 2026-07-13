import { guard } from '@/lib/auth';
import { uuidOr400 } from '@/lib/api-utils';
import { searchProject } from '@/lib/rag';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const u = new URL(req.url);
  const q = u.searchParams.get('q') ?? undefined;
  const tags = u.searchParams.get('tags')?.split(',').filter(Boolean);
  if (!q && !tags?.length)
    return Response.json({ error: { code: 'EMPTY_QUERY', message: '要帶 q 或 tags' } }, { status: 400 });
  try {
    return Response.json({ data: await searchProject(id, { q, tags }) });
  } catch (e: any) {
    return Response.json({ error: { code: 'SEARCH_FAILED', message: String(e?.message ?? e) } }, { status: 502 });
  }
}

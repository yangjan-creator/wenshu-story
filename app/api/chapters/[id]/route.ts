import { guard } from '@/lib/auth';
import { uuidOr400, notFound, conflict } from '@/lib/api-utils';
import { PatchChapterSchema } from '@/lib/contracts/chapters';
import { badRequest } from '@/lib/contracts/cards';
import { getChapter, patchChapter, archiveChapter } from '@/lib/repos/chapters';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const ch = await getChapter(id);
  return ch ? Response.json({ data: ch }) : notFound('章');
}

export async function PATCH(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const parsed = PatchChapterSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  const { baseVersion, ...patch } = parsed.data;
  const r = await patchChapter(id, baseVersion, patch);
  if (r.ok) return Response.json({ data: r.chapter });
  if (r.reason === 'not_found') return notFound('章');
  if (r.reason === 'final_locked')
    return Response.json(
      { error: { code: 'FINAL_LOCKED', message: '定稿章已鎖，先解鎖（status 改回 revising）才能改' }, current: r.current },
      { status: 423 },
    );
  return conflict(r.current);
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  await archiveChapter(id); // 封存不刪除
  return new Response(null, { status: 204 });
}

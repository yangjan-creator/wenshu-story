import { guard } from '@/lib/auth';
import { uuidOr400 } from '@/lib/api-utils';
import { CreateChapterSchema } from '@/lib/contracts/chapters';
import { badRequest } from '@/lib/contracts/cards';
import { createChapter, listChapters } from '@/lib/repos/chapters';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  // ?status=archived 看封存章（供復原前檢視，API Gap 1）；省略維持原行為（排除封存）。
  const status = new URL(req.url).searchParams.get('status') ?? undefined;
  return Response.json({ data: await listChapters(id, status) });
}

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const parsed = CreateChapterSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  const ch = await createChapter({ projectId: id, ...parsed.data });
  return Response.json({ data: ch }, { status: 201 });
}

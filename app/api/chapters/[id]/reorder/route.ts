import { guard } from '@/lib/auth';
import { uuidOr400 } from '@/lib/api-utils';
import { ReorderChapterSchema } from '@/lib/contracts/chapters';
import { badRequest } from '@/lib/contracts/cards';
import { reorderChapter } from '@/lib/repos/chapters';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const parsed = ReorderChapterSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  const ch = await reorderChapter(id, parsed.data.afterChapterId, parsed.data.volumeId);
  return ch
    ? Response.json({ data: ch })
    : Response.json({ error: { code: 'BAD_ANCHOR', message: '排序錨不存在或不同書' } }, { status: 400 });
}

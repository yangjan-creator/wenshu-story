import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { InsertAfterSchema } from '@/lib/contracts/chapters';
import { badRequest } from '@/lib/contracts/cards';
import { insertChapterAfter } from '@/lib/repos/chapters';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const parsed = InsertAfterSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  const ch = await insertChapterAfter(id, parsed.data.title ?? '');
  return ch ? Response.json({ data: ch }, { status: 201 }) : notFound('錨定章');
}

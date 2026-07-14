import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { getChapter } from '@/lib/repos/chapters';
import { runExtractCards } from '@/lib/extract-cards';

// 2026-07-14 老爹拍「補齊」：手動對一章正文跑萃取（自動萃取只掛在接受提案時；
// 萃取功能上線前已入文的舊章要靠這支補掃）。產出照樣是提案，不直寫。
type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const ch = await getChapter(id);
  if (!ch) return notFound('章');
  if (!ch.body_md?.trim()) return Response.json({ error: { code: 'EMPTY_BODY', message: '本章沒有正文可萃取' } }, { status: 422 });
  const r = await runExtractCards({ chapter: ch, newText: ch.body_md });
  return Response.json({ data: r }, { status: 201 });
}

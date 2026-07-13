import { guard } from '@/lib/auth';
import { uuidOr400 } from '@/lib/api-utils';
import { listRefsByChapter } from '@/lib/repos/foreshadows';

type Ctx = { params: Promise<{ id: string }> };

// 寫作頁側欄用：本章綁的全部埋點/回收點，帶伏筆名＋真相。
export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const refs = await listRefsByChapter(id);
  return Response.json({ data: refs });
}

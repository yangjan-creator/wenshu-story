import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { getChapter } from '@/lib/repos/chapters';
import { assembleDraftBeat } from '@/lib/assembler';

// G-2 context-preview：生成前看「會餵什麼」——脫稿查因的透明窗（web＋API 共用）。
type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const ch = await getChapter(id);
  if (!ch) return notFound('章');
  const beatNo = Number(new URL(req.url).searchParams.get('beatNo') ?? '1');
  const beat = (ch.beats ?? []).find((b) => b.no === beatNo);
  if (!beat) return Response.json({ error: { code: 'NO_BEAT', message: '找不到這一拍' } }, { status: 400 });
  try {
    const asm = await assembleDraftBeat({ chapter: ch, beat });
    return Response.json({ data: { system: asm.system, user: asm.user, report: asm.report } });
  } catch (e: any) {
    return Response.json({ error: { code: 'PREVIEW_FAILED', message: String(e?.message ?? e).slice(0, 200) } }, { status: 502 });
  }
}

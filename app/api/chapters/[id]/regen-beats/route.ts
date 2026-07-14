import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { getChapter, listChapters } from '@/lib/repos/chapters';
import { generateRestructureProposal } from '@/lib/modes/restructure-chapters';

// 2026-07-14 老爹拍「能不能在這個畫面多一個重生各拍」：章節頁一鍵——以本章「當下大綱」為唯一劇情依據，
// AI 重出整套拍表 → chapter-restructure 提案（審核卡在章節頁），接受才換拍。複用跨章重整的單章路徑。
type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const ch = await getChapter(id);
  if (!ch) return notFound('章');
  const no = (await listChapters(ch.project_id)).find((c) => c.id === id)?.display_no;
  if (!no) return notFound('章');
  const r = await generateRestructureProposal({
    projectId: ch.project_id, fromNo: no, toNo: no,
    instruction: '以本章「大綱」為唯一劇情依據，重新生成整套拍表（3-6 拍，每拍一場戲）。大綱若與現有拍矛盾，一律以大綱為準。',
  });
  if (!r.ok) return Response.json({ error: { code: 'REGEN_FAILED', message: r.message } }, { status: 422 });
  return Response.json({ data: { proposals: r.proposals, notes: r.notes } }, { status: 201 });
}

import { z } from 'zod';

import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { badRequest } from '@/lib/contracts/cards';
import { getProposal } from '@/lib/repos/proposals';
import { getChapter } from '@/lib/repos/chapters';
import { reviseByFeedback, type ReviseByFeedbackFail } from '@/lib/modes/revise-by-feedback';

type Ctx = { params: Promise<{ id: string }> };

const BodySchema = z.object({ feedback: z.string().trim().min(1).max(2000) }).strict();

const REASON_MSG: Record<ReviseByFeedbackFail['reason'], string> = {
  not_pending: '提案已不是待審狀態，無法重寫',
  wrong_kind: '只有帶拍號的新寫拍提案可以照反饋重寫',
  no_beat: '找不到這一拍，章節結構可能已變',
};

// 提案卡「照反饋修正重寫」：老爹針對這拍寫的反饋（不需要先有一致性審查矛盾）回爐重寫，
// 成功即產生替代提案、舊提案自動退場（見 lib/modes/revise-by-feedback.ts）。
export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const parsed = BodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  const p = await getProposal(id);
  if (!p) return notFound('提案');
  const ch = await getChapter(p.target_id);
  if (!ch) return notFound('章');

  const r = await reviseByFeedback({ proposal: p, chapter: ch, feedback: parsed.data.feedback });
  if (!r.ok) {
    // 適用性不符（非 pending／非帶拍新寫）＝呼叫端拿到的提案本來就不該送這條路，回 400；
    // draftBeat 內部真的找不到拍（章結構變了）算生成期失敗，沿 revise-by-findings 慣例回 422。
    if (r.reason === 'no_beat') {
      return Response.json(
        { error: { code: 'REVISE_BY_FEEDBACK_FAILED', reason: r.reason, message: REASON_MSG[r.reason] } },
        { status: 422 },
      );
    }
    return Response.json(
      { error: { code: 'NOT_ELIGIBLE', reason: r.reason, message: REASON_MSG[r.reason] } },
      { status: 400 },
    );
  }
  return Response.json({ data: { proposal: r.proposal, replacedProposalId: r.replacedProposalId } }, { status: 201 });
}

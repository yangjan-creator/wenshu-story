import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { getProposal } from '@/lib/repos/proposals';
import { getChapter } from '@/lib/repos/chapters';
import { reviseByFindings, type ReviseByFindingsFail } from '@/lib/modes/revise-by-findings';

type Ctx = { params: Promise<{ id: string }> };

const REASON_MSG: Record<ReviseByFindingsFail['reason'], string> = {
  not_pending: '提案已不是待審狀態，無法重寫',
  wrong_kind: '只有帶拍號的新寫拍提案可以照矛盾重寫',
  no_violations: '這張提案沒有硬約束矛盾，無需照矛盾重寫',
  no_beat: '找不到這一拍，章節結構可能已變',
};

// 提案卡「⟳ 照矛盾修正重寫」：矛盾清單回爐重寫該拍，成功即產生替代提案、舊提案自動退場（見 lib/modes/revise-by-findings.ts）。
export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const p = await getProposal(id);
  if (!p) return notFound('提案');
  const ch = await getChapter(p.target_id);
  if (!ch) return notFound('章');

  const r = await reviseByFindings({ proposal: p, chapter: ch });
  if (!r.ok) {
    return Response.json(
      { error: { code: 'REVISE_BY_FINDINGS_FAILED', reason: r.reason, message: REASON_MSG[r.reason] } },
      { status: 422 },
    );
  }
  return Response.json({ data: { proposal: r.proposal, replacedProposalId: r.replacedProposalId } }, { status: 201 });
}

import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { acceptProposal, getProposal, recordCheckOverride } from '@/lib/repos/proposals';
import { hasHardViolation } from '@/lib/consistency-check';
import { getChapter } from '@/lib/repos/chapters';
import { fireExtractCards } from '@/lib/extract-cards';
import { fireBeatRecap } from '@/lib/beat-recap';

type Ctx = { params: Promise<{ id: string }> };

// SPEC_原子事實治理 §5：一致性審查有硬約束矛盾（violation）時擋接受，需 ?force=1 才放行，
// 並記錄 overriddenBy:'user'（可回查誰放行的）。
export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const p = await getProposal(id);
  if (!p) return notFound('提案');
  const force = new URL(req.url).searchParams.get('force') === '1';
  const violating = hasHardViolation(p.checks);
  if (violating && !force) {
    return Response.json(
      { error: { code: 'CHECK_VIOLATION', message: '一致性審查發現矛盾事實，需 force=1 才能接受', findings: p.checks.findings } },
      { status: 409 },
    );
  }
  if (violating && force) await recordCheckOverride(id);
  const r = await acceptProposal(id);
  // 入文自動萃取（2026-07-14）：正文真的落地後才萃取。只等一次快速查章（取最新正文），
  // 真正的萃取（LLM 呼叫）用 fireExtractCards 起了就走，accept 回應不等它跑完。
  if (r.ok && (p.kind === 'text-append' || p.kind === 'text-revision')) {
    const newText = p.kind === 'text-append' ? p.payload.text : p.payload.replacement;
    try {
      const ch = await getChapter(p.target_id);
      if (ch) {
        fireExtractCards({ chapter: ch, newText });
        // 拍後摘要（2026-07-14）：只有 text-append 且帶 beat_no 才知道是「哪一拍」寫完了。
        if (p.kind === 'text-append' && p.payload?.beat_no != null) {
          fireBeatRecap({ chapter: ch, beatNo: p.payload.beat_no, newText });
        }
      }
    } catch (e: any) {
      console.error('[extract-cards/beat-recap] 取章失敗（不擋 accept）：', String(e?.message ?? e));
    }
  }
  return r.ok
    ? Response.json({ data: { applied: true } })
    : Response.json({ error: { code: 'APPLY_FAILED', message: r.reason } }, { status: 409 });
}

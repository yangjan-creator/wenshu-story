import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { acceptProposal, getProposal, recordCheckOverride } from '@/lib/repos/proposals';
import { hasHardViolation } from '@/lib/consistency-check';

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
  return r.ok
    ? Response.json({ data: { applied: true } })
    : Response.json({ error: { code: 'APPLY_FAILED', message: r.reason } }, { status: 409 });
}

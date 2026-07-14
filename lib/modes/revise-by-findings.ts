import type { Chapter } from '@/lib/repos/chapters';
import type { Proposal } from '@/lib/repos/proposals';
import { rejectProposal } from '@/lib/repos/proposals';
import { draftBeat } from '@/lib/modes/draft-beat';
import type { GenFn, GenJsonFn, Embedder } from '@/lib/gemini';
import type { CheckFinding } from '@/lib/consistency-check';

// 照矛盾修正重寫（fix-by-findings）：提案卡上「⟳ 照矛盾修正重寫」一鍵——把「上一版草稿＋矛盾清單」
// 塞進 draftBeat 既有的 instruction 擴充點（assembleDraftBeat 本就把 instruction 注入「本次額外指令」段），
// 不需另開組裝分支。產出新提案（同 beat_no）成功後才讓舊提案退場——中途失敗不留兩頭空。

export type ReviseByFindingsOk = { ok: true; proposal: Proposal; replacedProposalId: string };
export type ReviseByFindingsFail = { ok: false; reason: 'not_pending' | 'wrong_kind' | 'no_violations' | 'no_beat' };

export function violationFindings(checks: any): CheckFinding[] {
  return Array.isArray(checks?.findings) ? checks.findings.filter((f: CheckFinding) => f.verdict === 'violation') : [];
}

export async function reviseByFindings(x: {
  proposal: Proposal; chapter: Chapter;
  gen?: GenFn; embedder?: Embedder; checkGen?: GenJsonFn;
}): Promise<ReviseByFindingsOk | ReviseByFindingsFail> {
  const { proposal, chapter } = x;
  if (proposal.status !== 'pending') return { ok: false, reason: 'not_pending' };
  if (proposal.kind !== 'text-append' || proposal.payload?.beat_no == null) return { ok: false, reason: 'wrong_kind' };

  const violations = violationFindings(proposal.checks);
  if (violations.length === 0) return { ok: false, reason: 'no_violations' };

  const instruction = [
    `上一版草稿（有矛盾，需重寫）：${proposal.payload.text ?? ''}`,
    `審查矛盾清單（重寫時必須全部修正，其餘可用內容盡量保留）：`,
    violations.map((f) => `- 【${f.card}】「${f.quote}」— ${f.reason}`).join('\n'),
  ].join('\n\n');

  const r = await draftBeat({
    chapter, beatNo: proposal.payload.beat_no, instruction,
    gen: x.gen, embedder: x.embedder, checkGen: x.checkGen,
  });
  if (!r.ok) return { ok: false, reason: 'no_beat' };

  await rejectProposal(proposal.id); // 新提案已立，才讓舊提案退場
  return { ok: true, proposal: r.proposal, replacedProposalId: proposal.id };
}

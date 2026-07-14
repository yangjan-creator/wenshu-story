import type { Chapter } from '@/lib/repos/chapters';
import type { Proposal } from '@/lib/repos/proposals';
import { rejectProposal } from '@/lib/repos/proposals';
import { draftBeat } from '@/lib/modes/draft-beat';
import type { GenFn, GenJsonFn, Embedder } from '@/lib/gemini';

// 提案卡「照反饋修正重寫」（2026-07-16 老爹「生成完，要有一個獨立的欄位針對這拍生成，反饋修改的
// 部分，不然我看到問題也只能先核准整篇才能改」）：跟 revise-by-findings 共用 draftBeat 骨架——
// 把「上一版草稿＋老爹反饋」塞進既有的 instruction 擴充點對同一拍重新生成。跟 revise-by-findings
// 的差異：不要求提案已有一致性審查矛盾，只要還是 pending 的帶拍新寫提案就能用。
// 新提案建立成功後才讓舊提案退場——先立後破，中途失敗（draftBeat 拋錯）舊提案維持 pending。

export type ReviseByFeedbackOk = { ok: true; proposal: Proposal; replacedProposalId: string };
export type ReviseByFeedbackFail = { ok: false; reason: 'not_pending' | 'wrong_kind' | 'no_beat' };

export async function reviseByFeedback(x: {
  proposal: Proposal; chapter: Chapter; feedback: string;
  gen?: GenFn; embedder?: Embedder; checkGen?: GenJsonFn;
}): Promise<ReviseByFeedbackOk | ReviseByFeedbackFail> {
  const { proposal, chapter, feedback } = x;
  if (proposal.status !== 'pending') return { ok: false, reason: 'not_pending' };
  if (proposal.kind !== 'text-append' || proposal.payload?.beat_no == null) return { ok: false, reason: 'wrong_kind' };

  const instruction = [
    `上一版草稿：${proposal.payload.text ?? ''}`,
    `老爹針對這拍的反饋（重寫時必須處理，其餘可用內容盡量保留）：${feedback}`,
  ].join('\n\n');

  const r = await draftBeat({
    chapter, beatNo: proposal.payload.beat_no, instruction,
    gen: x.gen, embedder: x.embedder, checkGen: x.checkGen,
  });
  if (!r.ok) return { ok: false, reason: 'no_beat' };

  await rejectProposal(proposal.id); // 新提案已立，才讓舊提案退場
  return { ok: true, proposal: r.proposal, replacedProposalId: proposal.id };
}

import { pool } from '@/lib/db';
import type { Chapter } from '@/lib/repos/chapters';
import { assembleDraftBeat, type AssembleReport } from '@/lib/assembler';
import { geminiGenerate, type GenFn, type GenJsonFn, type Embedder } from '@/lib/gemini';
import { getModels } from '@/lib/repos/settings';
import { createProposal, latestAppliedBeatText, type Proposal } from '@/lib/repos/proposals';
import { runConsistencyCheck } from '@/lib/consistency-check';

// draft-beat 生成＋落提案：Plan 05 generate route 抽出的共用邏輯，Plan 06 對話路由也用這條
// （行為不變——同一套組裝器/模型/gen_calls 記帳，只是呼叫端從 route 變兩個）。
// 2026-07-15「取代重寫」：replaceBeat=true 時，生成完不直接 append，改找本拍上一版「已入文」
// 文字在目前正文裡的位置——逐字唯一命中才發 text-revision（接受＝取代舊版）；找不到／被手改過／
// 命中不唯一都退回原本 text-append 接續行為，並在回傳帶 fallback 讓呼叫端提示使用者。

export type DraftBeatFallbackReason = 'no_applied_text' | 'text_not_found' | 'text_ambiguous';
export type DraftBeatOk = {
  ok: true; proposal: Proposal; report: AssembleReport;
  fallback?: { reason: DraftBeatFallbackReason }; // 有值＝replaceBeat 要求了但退回接續生成
};
export type DraftBeatFail = { ok: false; reason: 'no_beat' };

export async function draftBeat(x: {
  chapter: Chapter;
  beatNo: number | undefined; // undefined ＝找不到拍，同原 generate route 行為（NO_BEAT）
  instruction?: string;
  replaceBeat?: boolean; // 取代重寫（前端「⟳ 取代重寫」鈕）；預設 false＝原本接續生成行為不變
  gen?: GenFn;
  embedder?: Embedder; // Plan 07B：batch-draft 注入假 embedder 供測試，預設走 assembler 內建
  checkGen?: GenJsonFn; // S3：一致性審查注入用假 GenJsonFn，同 gen/embedder 慣例
}): Promise<DraftBeatOk | DraftBeatFail> {
  const beat = (x.chapter.beats ?? []).find((b) => b.no === x.beatNo);
  if (!beat) return { ok: false, reason: 'no_beat' };

  const t0 = Date.now();
  const asm = await assembleDraftBeat({ chapter: x.chapter, beat, instruction: x.instruction, embedder: x.embedder });
  const models = await getModels(); // 後台選的 > env
  const gen = x.gen ?? geminiGenerate;
  const out = await gen({ system: asm.system, user: asm.user, model: models.main, temperature: 0.8 });
  const text = out.text.trim();

  let kind: 'text-append' | 'text-revision' = 'text-append';
  let payload: Record<string, unknown> = { text, beat_no: x.beatNo };
  let fallback: { reason: DraftBeatFallbackReason } | undefined;

  if (x.replaceBeat) {
    const prev = await latestAppliedBeatText(x.chapter.id, x.beatNo!);
    const oldText: string | undefined = prev?.payload?.text;
    if (!oldText) {
      fallback = { reason: 'no_applied_text' };
    } else {
      const first = x.chapter.body_md.indexOf(oldText);
      if (first < 0) fallback = { reason: 'text_not_found' };
      else if (x.chapter.body_md.indexOf(oldText, first + 1) >= 0) fallback = { reason: 'text_ambiguous' };
      else { kind = 'text-revision'; payload = { anchor_quote: oldText, replacement: text, beat_no: x.beatNo }; }
    }
  }

  const proposal = await createProposal({ projectId: x.chapter.project_id, kind, targetId: x.chapter.id, payload });

  await pool.query(
    `insert into gen_calls(project_id, mode, prompt_tokens, output_tokens, ms, meta)
     values($1,$2,$3,$4,$5,$6::jsonb)`,
    [
      x.chapter.project_id,
      'draft-beat',
      out.promptTokens ?? null,
      out.outputTokens ?? null,
      Date.now() - t0,
      // PROMPT 稽核軌跡（API Gap 3）：system/user 各截 20000 字存進 meta，供事後回放核對生成依據。
      JSON.stringify({
        model: models.main,
        dropped: asm.report.dropped,
        system: asm.system.slice(0, 20000),
        user: asm.user.slice(0, 20000),
      }),
    ],
  );

  // S3 一致性審查站（SPEC §5）：draft-beat 提案建立後自動跑，checker 失敗不擋提案（存 {error}）。
  const checks = await runConsistencyCheck({ chapter: x.chapter, proposalId: proposal.id, text, gen: x.checkGen });

  return { ok: true, proposal: { ...proposal, checks }, report: asm.report, fallback };
}

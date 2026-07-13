import { pool } from '@/lib/db';
import type { Chapter } from '@/lib/repos/chapters';
import { assembleDraftBeat, type AssembleReport } from '@/lib/assembler';
import { geminiGenerate, type GenFn, type GenJsonFn, type Embedder } from '@/lib/gemini';
import { getModels } from '@/lib/repos/settings';
import { createProposal, type Proposal } from '@/lib/repos/proposals';
import { runConsistencyCheck } from '@/lib/consistency-check';

// draft-beat 生成＋落提案：Plan 05 generate route 抽出的共用邏輯，Plan 06 對話路由也用這條
// （行為不變——同一套組裝器/模型/gen_calls 記帳，只是呼叫端從 route 變兩個）。

export type DraftBeatOk = { ok: true; proposal: Proposal; report: AssembleReport };
export type DraftBeatFail = { ok: false; reason: 'no_beat' };

export async function draftBeat(x: {
  chapter: Chapter;
  beatNo: number | undefined; // undefined ＝找不到拍，同原 generate route 行為（NO_BEAT）
  instruction?: string;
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

  const proposal = await createProposal({
    projectId: x.chapter.project_id,
    kind: 'text-append',
    targetId: x.chapter.id,
    payload: { text: out.text.trim(), beat_no: x.beatNo },
  });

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
  const checks = await runConsistencyCheck({
    chapter: x.chapter, proposalId: proposal.id, text: out.text.trim(), gen: x.checkGen,
  });

  return { ok: true, proposal: { ...proposal, checks }, report: asm.report };
}

import { z } from 'zod';
import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { badRequest } from '@/lib/contracts/cards';
import { getChapter, type Chapter } from '@/lib/repos/chapters';
import { assembleReviseSpan, type AssembleReport } from '@/lib/assembler';
import { geminiGenerate, geminiGenerateStream } from '@/lib/gemini';
import { getModels } from '@/lib/repos/settings';
import { createProposal, type Proposal } from '@/lib/repos/proposals';
import { draftBeat } from '@/lib/modes/draft-beat';
import { runConsistencyCheck } from '@/lib/consistency-check';
import { pool } from '@/lib/db';

const GenSchema = z
  .object({
    mode: z.enum(['draft-beat', 'revise-span']),
    beatNo: z.number().int().positive().optional(),
    span: z.string().min(4).optional(),
    instruction: z.string().optional(),
    replaceBeat: z.boolean().optional(), // draft-beat「取代重寫」——找本拍舊文字發 text-revision 而非接續
  })
  .strict();

type Ctx = { params: Promise<{ id: string }> };

function sseEvent(obj: any): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(obj)}\n\n`);
}

/** 串流回應骨架（Plan 09 A）：run() 內做生成＋落 proposal/gen_calls，onDelta 逐字回吐給 client；
 * 成功吐 {proposal,report,done:true}，任何失敗（含驗證性錯誤）吐 {error} 後照樣 close——
 * 不留 client 掛著等一個永遠不會來的事件。 */
function streamResponse(
  run: (onDelta: (chunk: string) => void) => Promise<{ proposal: Proposal; report: AssembleReport; fallback?: unknown }>,
): Response {
  const body = new ReadableStream({
    async start(controller) {
      try {
        const { proposal, report, fallback } = await run((chunk) => controller.enqueue(sseEvent({ delta: chunk })));
        controller.enqueue(sseEvent({ proposal, report, fallback, done: true }));
      } catch (e: any) {
        controller.enqueue(sseEvent({ error: String(e?.message ?? e).slice(0, 300) }));
      } finally {
        controller.close();
      }
    },
  });
  return new Response(body, {
    headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' },
  });
}

/** revise-span 落提案＋gen_calls 記帳，串流／非串流兩條路徑共用（原本各存一份，容易 drift）。 */
async function persistReviseSpan(x: {
  chapter: Chapter; span: string; text: string; model: string;
  promptTokens?: number; outputTokens?: number; ms: number; system: string; user: string; report: AssembleReport;
}): Promise<{ proposal: Proposal; report: AssembleReport }> {
  const payload = { anchor_quote: x.span, replacement: x.text.trim() };
  const proposal = await createProposal({ projectId: x.chapter.project_id, kind: 'text-revision', targetId: x.chapter.id, payload });
  await pool.query(
    `insert into gen_calls(project_id, mode, prompt_tokens, output_tokens, ms, meta)
     values($1,'revise-span',$2,$3,$4,$5::jsonb)`,
    [x.chapter.project_id, x.promptTokens ?? null, x.outputTokens ?? null, x.ms,
     // PROMPT 稽核軌跡（API Gap 3）：system/user 各截 20000 字存進 meta，供事後回放核對生成依據。
     JSON.stringify({ model: x.model, dropped: x.report.dropped, system: x.system.slice(0, 20000), user: x.user.slice(0, 20000) })],
  );
  // S3 一致性審查站（SPEC §5）：revise-span 提案建立後自動跑，checker 失敗不擋提案（存 {error}）。
  const checks = await runConsistencyCheck({ chapter: x.chapter, proposalId: proposal.id, text: payload.replacement });
  return { proposal: { ...proposal, checks }, report: x.report };
}

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const parsed = GenSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  const ch = await getChapter(id);
  if (!ch) return notFound('章');
  if (ch.status === 'final')
    return Response.json({ error: { code: 'FINAL_LOCKED', message: '定稿章先解鎖' } }, { status: 423 });

  const streaming = new URL(req.url).searchParams.get('stream') === '1'; // writer 頁「生成此拍」即時看字
  const t0 = Date.now();

  try {
    if (parsed.data.mode === 'draft-beat') {
      if (!(ch.beats ?? []).some((b) => b.no === parsed.data.beatNo))
        return Response.json({ error: { code: 'NO_BEAT', message: '找不到這一拍，先在章節頁加拍' } }, { status: 400 });
      // S1 大綱閘門（SPEC §3）：draft-beat 未確認大綱不可生成；revise-span 不受此閘（下方另一分支）。
      if (!ch.flags?.outline_confirmed)
        return Response.json({ error: { code: 'OUTLINE_NOT_CONFIRMED', message: '大綱尚未確認，請先在章節頁確認大綱' } }, { status: 422 });

      if (streaming) {
        return streamResponse(async (onDelta) => {
          const r = await draftBeat({
            chapter: ch, beatNo: parsed.data.beatNo, instruction: parsed.data.instruction,
            replaceBeat: parsed.data.replaceBeat,
            gen: (x) => geminiGenerateStream({ ...x, onDelta }),
          });
          if (!r.ok) throw new Error('找不到這一拍，先在章節頁加拍'); // 上面已檢查過，理論不可達，防禦寫法
          return { proposal: r.proposal, report: r.report, fallback: r.fallback };
        });
      }

      // 共用邏輯抽到 lib/modes/draft-beat.ts（Plan 06 對話路由也用這條，行為不變）
      const r = await draftBeat({ chapter: ch, beatNo: parsed.data.beatNo, instruction: parsed.data.instruction, replaceBeat: parsed.data.replaceBeat });
      if (!r.ok) return Response.json({ error: { code: 'NO_BEAT', message: '找不到這一拍，先在章節頁加拍' } }, { status: 400 });
      return Response.json({ data: { proposal: r.proposal, report: r.report, fallback: r.fallback } }, { status: 201 });
    }

    if (!parsed.data.span || !parsed.data.instruction)
      return Response.json({ error: { code: 'NEED_SPAN', message: 'revise-span 要帶 span 與 instruction' } }, { status: 400 });
    if (!ch.body_md.includes(parsed.data.span))
      return Response.json({ error: { code: 'SPAN_NOT_FOUND', message: '圈選段不在正文裡（可能已被改）' } }, { status: 409 });

    if (streaming) {
      return streamResponse(async (onDelta) => {
        const asm = await assembleReviseSpan({ chapter: ch, span: parsed.data.span!, instruction: parsed.data.instruction! });
        const models = await getModels();
        const out = await geminiGenerateStream({ system: asm.system, user: asm.user, model: models.main, temperature: 0.8, onDelta });
        return persistReviseSpan({
          chapter: ch, span: parsed.data.span!, text: out.text, model: models.main,
          promptTokens: out.promptTokens, outputTokens: out.outputTokens, ms: Date.now() - t0,
          system: asm.system, user: asm.user, report: asm.report,
        });
      });
    }

    const asm = await assembleReviseSpan({ chapter: ch, span: parsed.data.span, instruction: parsed.data.instruction });
    const models = await getModels(); // 後台選的 > env（老爹 2026-07-12 拍）
    const out = await geminiGenerate({ system: asm.system, user: asm.user, model: models.main, temperature: 0.8 });
    const { proposal, report } = await persistReviseSpan({
      chapter: ch, span: parsed.data.span, text: out.text, model: models.main,
      promptTokens: out.promptTokens, outputTokens: out.outputTokens, ms: Date.now() - t0,
      system: asm.system, user: asm.user, report: asm.report,
    });
    return Response.json({ data: { proposal, report } }, { status: 201 });
  } catch (e: any) {
    return Response.json({ error: { code: 'GENERATE_FAILED', message: String(e?.message ?? e).slice(0, 300) } }, { status: 502 });
  }
}

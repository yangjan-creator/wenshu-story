import { z } from 'zod';
import { guard } from '@/lib/auth';
import { uuidOr400 } from '@/lib/api-utils';
import { badRequest } from '@/lib/contracts/cards';
import { getChapter } from '@/lib/repos/chapters';
import { routeIntent } from '@/lib/router';
import { draftBeat } from '@/lib/modes/draft-beat';
import { generateSplitProposal } from '@/lib/modes/split-chapter';
import { generateInsertChapterProposal } from '@/lib/modes/insert-chapter';
import { generateRestructureProposal } from '@/lib/modes/restructure-chapters';
import { answerQuestion } from '@/lib/modes/ask';
import { assembleReviseSpan } from '@/lib/assembler';
import { geminiGenerate } from '@/lib/gemini';
import { getModels } from '@/lib/repos/settings';
import { createProposal, type Proposal } from '@/lib/repos/proposals';
import { appendMessage, listRecentMessages } from '@/lib/repos/chat';

// §6.3.2 對話管線：Router 判模式 → 逐 action 執行（生成類落提案）→ 存 chat_messages → 回 reply/proposals/clarify。

const ChatSchema = z
  .object({
    text: z.string().min(1),
    context: z.object({ chapterId: z.string().uuid().optional() }).strict().optional(),
  })
  .strict();

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const parsed = ChatSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  const { text, context = {} } = parsed.data;

  await appendMessage({ projectId: id, role: 'user', text, context });

  const chapter = context.chapterId ? await getChapter(context.chapterId) : null;
  const routed = await routeIntent({
    text,
    context: { chapterId: context.chapterId, chapterTitle: chapter?.title, beatCount: chapter?.beats?.length },
  });

  // 含糊句（actions 空＋有反問）：直接反問，不亂做
  if (routed.actions.length === 0 && routed.clarify_question) {
    await appendMessage({ projectId: id, role: 'ai', text: routed.clarify_question });
    return Response.json({ data: { reply: routed.clarify_question, proposals: [], clarify: routed.clarify_question } });
  }

  const proposals: Proposal[] = [];
  const replyParts: string[] = [];
  let sources: { text: string }[] | undefined;

  try {
    for (const action of routed.actions) {
      if (action.mode === 'draft-beat') {
        if (!chapter) { replyParts.push('要先在章節頁選一章才能寫拍。'); continue; }
        const r = await draftBeat({ chapter, beatNo: action.params.beatNo, instruction: action.params.instruction });
        if (!r.ok) { replyParts.push('找不到這一拍，先在章節頁加拍。'); continue; }
        proposals.push(r.proposal);
        replyParts.push('已生成一段正文提案，請在下方核可。');
      } else if (action.mode === 'revise-span') {
        const span: string | undefined = action.params.span;
        if (!chapter) { replyParts.push('要先選一章才能改段落。'); continue; }
        if (!span || !chapter.body_md.includes(span)) {
          replyParts.push('圈選的段落不在正文裡（可能已被改），能重新貼一次原句嗎？');
          continue;
        }
        const asm = await assembleReviseSpan({ chapter, span, instruction: action.params.instruction ?? '' });
        const models = await getModels();
        const out = await geminiGenerate({ system: asm.system, user: asm.user, model: models.main, temperature: 0.8 });
        const proposal = await createProposal({
          projectId: chapter.project_id, kind: 'text-revision', targetId: chapter.id,
          payload: { anchor_quote: span, replacement: out.text.trim() },
        });
        proposals.push(proposal);
        replyParts.push('已生成一段修訂提案，請在下方核可。');
      } else if (action.mode === 'split-chapter') {
        if (!chapter) { replyParts.push('要先選一章才能拆章。'); continue; }
        const proposal = await generateSplitProposal({ chapterId: chapter.id, instruction: action.params.instruction ?? text });
        proposals.push(proposal);
        replyParts.push('出了一個拆章提案，請在下方核可。');
      } else if (action.mode === 'insert-chapter') {
        const r = await generateInsertChapterProposal({
          projectId: id,
          position: action.params.position,
          afterTitle: action.params.afterTitle,
          hint: action.params.hint ?? text,
        });
        if (!r.ok) { replyParts.push(r.message); continue; }
        proposals.push(r.proposal);
        replyParts.push('出了一個插入新章的提案，請在下方核可。');
      } else if (action.mode === 'restructure-chapters') {
        const fromNo: number | undefined = action.params.fromNo;
        const toNo: number | undefined = action.params.toNo;
        if (fromNo === undefined || toNo === undefined) { replyParts.push('抓不到要整理第幾章到第幾章，能講清楚範圍嗎？'); continue; }
        const r = await generateRestructureProposal({ projectId: id, fromNo, toNo, instruction: action.params.instruction ?? text });
        if (!r.ok) { replyParts.push(r.message); continue; }
        proposals.push(...r.proposals);
        replyParts.push(
          r.proposals.length > 0
            ? `重新看過第 ${fromNo} 章到第 ${toNo} 章，出了 ${r.proposals.length} 張結構調整提案，請在下方核可。\n${r.notes}`
            : `重新看過第 ${fromNo} 章到第 ${toNo} 章，沒發現需要調整結構的地方。\n${r.notes}`,
        );
      } else if (action.mode === 'ask') {
        const r = await answerQuestion({ projectId: id, question: action.params.question ?? text });
        replyParts.push(r.answer);
        sources = r.sources;
      }
    }
  } catch (e: any) {
    return Response.json({ error: { code: 'CHAT_FAILED', message: String(e?.message ?? e).slice(0, 300) } }, { status: 502 });
  }

  const reply = replyParts.join('\n') || (routed.clarify_question ?? '沒有可以執行的動作。');
  await appendMessage({ projectId: id, role: 'ai', text: reply, proposalIds: proposals.map((p) => p.id) });

  return Response.json({
    data: { reply, proposals, clarify: routed.clarify_question, ...(sources ? { sources } : {}) },
  });
}

export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  return Response.json({ data: await listRecentMessages(id, 50) });
}

import { z } from 'zod';

import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { badRequest } from '@/lib/contracts/cards';
import { getChapter } from '@/lib/repos/chapters';
import { createProposal, listProposals } from '@/lib/repos/proposals';
import { runConsistencyCheck } from '@/lib/consistency-check';

type Ctx = { params: Promise<{ id: string }> };

// 外部提案門（2026-07-12 老爹拍半自動協作後補）：墨等外部 LLM 接口把生成 JSON 回交系統的唯一入口。
// 收發對等（§20.7）：kind 與 payload 用 discriminated union 鎖死，查無 kind 進不來。
const SubmitProposalSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text-append'), targetId: z.string().uuid(), payload: z.object({ text: z.string().min(1), beat_no: z.number().int().optional() }).strict() }),
  z.object({
    kind: z.literal('text-revision'), targetId: z.string().uuid(),
    payload: z.object({ anchor_quote: z.string().min(1), replacement: z.string(), beat_no: z.number().int().optional() }).strict(),
  }),
]);

export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const status = new URL(req.url).searchParams.get('status') ?? 'pending';
  return Response.json({ data: await listProposals(id, status) });
}

export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const parsed = SubmitProposalSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);
  // 目標章必須存在且屬本書——擋跨書掛提案
  const ch = await getChapter(parsed.data.targetId);
  if (!ch || ch.project_id !== id) return notFound('章');
  const p = await createProposal({ projectId: id, ...parsed.data, author: 'claude' });
  // S3 一致性審查站（SPEC §5）：外部提案門是墨等外部 LLM 接口回交正文的入口，同樣要跑審查，
  // 不能因為走這條路就繞過比對（§2 鐵律 0：系統是唯一組稿者）。
  const text = parsed.data.kind === 'text-append' ? parsed.data.payload.text : parsed.data.payload.replacement;
  const checks = await runConsistencyCheck({ chapter: ch, proposalId: p.id, text });
  return Response.json({ data: { ...p, checks } }, { status: 201 });
}

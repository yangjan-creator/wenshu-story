import { guard } from '@/lib/auth';
import { uuidOr400 } from '@/lib/api-utils';
import { CreateJobSchema } from '@/lib/contracts/jobs';
import { badRequest } from '@/lib/contracts/cards';
import { createJob, getJob } from '@/lib/repos/jobs';
import { runBatchDraft } from '@/lib/modes/batch-draft';

type Ctx = { params: Promise<{ id: string }> };

// 夜間批次由 agent 走 API 分批打；本 route 同步跑＝M1 簡版佇列（beatNos ≤10 一次 request 內跑完）。
export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const parsed = CreateJobSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(parsed.error.issues);

  const job = await createJob({
    projectId: id,
    kind: parsed.data.kind,
    params: { chapterId: parsed.data.chapterId, beatNos: parsed.data.beatNos },
  });
  await runBatchDraft({ jobId: job.id });
  return Response.json({ data: await getJob(job.id) }, { status: 201 });
}

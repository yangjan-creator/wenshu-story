import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { getCardWithFacts } from '@/lib/repos/cards';
import { runCalibrate } from '@/lib/calibrate';

type Ctx = { params: Promise<{ id: string }> };

// SPEC_原子事實治理 §9 卡片校準：人工觸發、一次一卡。violation/stale 已在 runCalibrate 內
// 自動開 fact-update 提案；這裡只負責 404 與把報告原樣交回前端。
export async function POST(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const card = await getCardWithFacts(id);
  if (!card) return notFound('卡');

  const result = await runCalibrate({ cardId: id });
  if ('error' in result) return Response.json({ error: { code: 'CALIBRATE_FAILED', message: result.error } }, { status: 502 });
  return Response.json({ data: result });
}

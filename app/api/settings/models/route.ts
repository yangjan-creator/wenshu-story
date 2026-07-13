import { guard } from '@/lib/auth';
import { z } from 'zod';
import { getModels, setSetting } from '@/lib/repos/settings';

const ModelsSchema = z
  .object({
    main: z.string().min(1),  // 真正生成的（正文/排綱/審稿）
    lite: z.string().min(1),  // 小分類的（意圖路由/tag 標註/機械）
    checker: z.string().min(1).optional(), // 一致性審查站（SPEC_原子事實治理 §5）；不帶＝吃 lite
  })
  .strict();

export async function GET(req: Request) {
  const g = guard(req);
  if (g) return g;
  return Response.json({ data: await getModels() });
}

export async function PATCH(req: Request) {
  const g = guard(req);
  if (g) return g;
  const parsed = ModelsSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success)
    return Response.json(
      { error: { code: 'VALIDATION', message: '欄位不合', details: parsed.error.issues } },
      { status: 400 },
    );
  await setSetting('models', parsed.data);
  return Response.json({ data: await getModels() });
}

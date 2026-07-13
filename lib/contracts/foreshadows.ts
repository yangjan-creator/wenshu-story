import { z } from 'zod';

// §20.1-6：全 strict，不准自創欄位。
export const CreateForeshadowSchema = z
  .object({
    name: z.string().min(1),
    truthMd: z.string().optional(),
    payoffChapterId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const PatchForeshadowSchema = z
  .object({
    name: z.string().min(1).optional(),
    truthMd: z.string().optional(),
    payoffChapterId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const AddRefSchema = z
  .object({
    chapterId: z.string().uuid(),
    beatNo: z.number().int().optional(),
    kind: z.enum(['plant', 'payoff']),
    excerpt: z.string().optional(),
  })
  .strict();

export const RemoveRefSchema = z
  .object({
    chapterId: z.string().uuid(),
    kind: z.enum(['plant', 'payoff']),
    beatNo: z.number().int().optional(),
  })
  .strict();

export function badRequest(issues: unknown) {
  return Response.json({ error: { code: 'VALIDATION', message: '欄位不合', details: issues } }, { status: 400 });
}

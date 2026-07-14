import { z } from 'zod';
import { CARD_TYPES } from '@/lib/repos/cards';

// §20.1-6：全 strict，不准自創欄位。
export const CreateCardSchema = z
  .object({
    type: z.enum(CARD_TYPES),
    title: z.string().min(1),
    aliases: z.array(z.string().min(1)).optional(),
    parentCardId: z.string().uuid().nullable().optional(),
    notesMd: z.string().optional(),
  })
  .strict();

export const PatchCardSchema = z
  .object({
    title: z.string().min(1).optional(),
    aliases: z.array(z.string().min(1)).optional(),
    fields: z.record(z.string(), z.unknown()).optional(), // 星級等附加屬性
    tags: z.array(z.string().min(1)).optional(),
    type: z.enum(CARD_TYPES).optional(),
    status: z.enum(['draft', 'canon']).optional(),
    parentCardId: z.string().uuid().nullable().optional(),
    notesMd: z.string().optional(),
    revealAtChapterId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const CreateFactSchema = z
  .object({
    text: z.string().min(1),
    tags: z.array(z.string().min(1)).optional(),
    revealAtChapterId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const PatchFactSchema = z
  .object({
    text: z.string().min(1).optional(),
    tags: z.array(z.string().min(1)).optional(),
    revealAtChapterId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const ReorderFactSchema = z.object({ afterFactId: z.string().uuid().nullable() }).strict();
export const MoveFactSchema = z.object({ toCardId: z.string().uuid() }).strict();

export function badRequest(issues: unknown) {
  return Response.json({ error: { code: 'VALIDATION', message: '欄位不合', details: issues } }, { status: 400 });
}

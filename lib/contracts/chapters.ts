import { z } from 'zod';

export const BeatSchema = z
  .object({
    no: z.number().int().positive(),
    summary: z.string().min(1),
    scene: z.string().optional(),
    card_refs: z.array(z.string().uuid()).optional(),
    tags: z.array(z.string()).optional(),
  })
  .strict();

export const CreateVolumeSchema = z
  .object({
    title: z.string().min(1),
    kind: z.enum(['volume', 'group']).optional(),
    parentId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const CreateChapterSchema = z
  .object({ title: z.string().optional(), volumeId: z.string().uuid().nullable().optional() })
  .strict();

export const PatchChapterSchema = z
  .object({
    baseVersion: z.number().int().positive(),         // API-2 樂觀鎖：必帶
    title: z.string().optional(),
    outlineMd: z.string().optional(),
    beats: z.array(BeatSchema).optional(),
    bodyMd: z.string().optional(),
    status: z.enum(['outline', 'draft', 'revising', 'final']).optional(),
    volumeId: z.string().uuid().nullable().optional(),
    // S1 大綱閘門（SPEC_原子事實治理 §3）：僅開放 outline_confirmed，不做自創欄位的通用桶。
    flags: z.object({ outline_confirmed: z.boolean() }).partial().strict().optional(),
  })
  .strict();

export const InsertAfterSchema = z.object({ title: z.string().optional() }).strict();
export const ReorderChapterSchema = z
  .object({ afterChapterId: z.string().uuid().nullable(), volumeId: z.string().uuid().nullable().optional() })
  .strict();

import { z } from 'zod';

// SPEC §20.1-6：schema 一律 strict（additionalProperties:false），AI/客戶端不准自創欄位。
export const LengthPlanSchema = z
  .object({
    targetWords: z.number().int().positive(),
    wordsPerChapter: z.tuple([z.number().int().positive(), z.number().int().positive()]),
    beatsPerChapter: z.tuple([z.number().int().positive(), z.number().int().positive()]),
    volumes: z.array(z.object({ title: z.string().min(1), share: z.number().positive() }).strict()).min(1),
  })
  .strict();

export const CreateProjectSchema = z
  .object({
    name: z.string().min(1),
    lengthPlan: LengthPlanSchema.optional(),
  })
  .strict();

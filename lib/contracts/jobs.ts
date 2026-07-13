import { z } from 'zod';

// §20.1-6：全 strict，不准自創欄位。M1 只有 batch-draft 一種 kind。
export const CreateJobSchema = z
  .object({
    kind: z.literal('batch-draft'),
    chapterId: z.string().uuid(),
    beatNos: z.array(z.number().int()).min(1).max(10),
  })
  .strict();

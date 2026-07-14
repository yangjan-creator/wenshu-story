import { z } from 'zod';

export const PublishEpisodeSchema = z
  .object({
    episode_no: z.number().int().positive(),
    title: z.string().min(1),
    body_md: z.string().min(1),
    source_chapter_ids: z.array(z.string().uuid()).min(1),
  })
  .strict();

export const PublishSchema = z.object({ episodes: z.array(PublishEpisodeSchema).min(1) }).strict();

export function badRequest(issues: unknown) {
  return Response.json({ error: { code: 'VALIDATION', message: '欄位不合', details: issues } }, { status: 400 });
}

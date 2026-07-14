import { uuidOr400, notFound } from '@/lib/api-utils';
import { getPublicBook, getPublicEpisode, listProjectPublications } from '@/lib/repos/publications';

type Ctx = { params: Promise<{ id: string; no: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const { id, no } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const episodeNo = Number(no);
  if (!Number.isInteger(episodeNo) || episodeNo < 1) {
    return Response.json({ error: { code: 'BAD_ID', message: '話號不是有效正整數' } }, { status: 400 });
  }
  const [book, episode, episodes] = await Promise.all([
    getPublicBook(id),
    getPublicEpisode(id, episodeNo),
    listProjectPublications(id),
  ]);
  if (!book || !episode) return notFound('公開話');
  const nos = episodes.map((ep) => ep.episode_no);
  const idx = nos.indexOf(episodeNo);
  return Response.json({
    data: {
      book,
      episode,
      prev_episode_no: idx > 0 ? nos[idx - 1] : null,
      next_episode_no: idx >= 0 && idx < nos.length - 1 ? nos[idx + 1] : null,
    },
  });
}

import { uuidOr400, notFound } from '@/lib/api-utils';
import { getPublicBook, listProjectPublications } from '@/lib/repos/publications';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const book = await getPublicBook(id);
  if (!book) return notFound('公開作品');
  const episodes = await listProjectPublications(id);
  return Response.json({
    data: {
      ...book,
      episodes: episodes.map((ep) => ({
        id: ep.id,
        episode_no: ep.episode_no,
        title: ep.title,
        chars: ep.body_md.length,
        published_at: ep.published_at,
        updated_at: ep.updated_at,
      })),
    },
  });
}

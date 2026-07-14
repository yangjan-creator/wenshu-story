import { pool } from '@/lib/db';
import { listChapterBodies } from '@/lib/repos/chapters';
import { sliceForReading, type ReadSlice } from '@/lib/read-slices';

export type Publication = {
  id: string;
  project_id: string;
  episode_no: number;
  title: string;
  body_md: string;
  source_chapter_ids: string[];
  published_at: string;
  updated_at: string;
};

export type PublishEpisodeInput = {
  episode_no: number;
  title: string;
  body_md: string;
  source_chapter_ids: string[];
};

export type PublicBook = {
  id: string;
  name: string;
  episode_count: number;
  first_published_at: string;
  last_updated_at: string;
  total_chars: number;
};

function titleFromSlice(s: ReadSlice): string {
  const titles = [...new Set(s.parts.map((p) => p.chapterTitle).filter(Boolean))];
  if (titles.length === 0) return `第 ${s.no} 話`;
  if (titles.length === 1) return `第 ${s.no} 話　${titles[0]}`;
  return `第 ${s.no} 話　${titles[0]}至${titles[titles.length - 1]}`;
}

export async function buildPublishPreview(projectId: string): Promise<PublishEpisodeInput[]> {
  const chapters = await listChapterBodies(projectId);
  return sliceForReading(chapters).map((s) => ({
    episode_no: s.no,
    title: titleFromSlice(s),
    body_md: s.parts.map((p) => p.text).join('\n\n'),
    source_chapter_ids: [...new Set(s.parts.map((p) => p.chapterId))],
  }));
}

export async function listProjectPublications(projectId: string): Promise<Publication[]> {
  return (
    await pool.query(
      `select * from publications where project_id=$1 order by episode_no`,
      [projectId],
    )
  ).rows;
}

export async function publishEpisodes(projectId: string, episodes: PublishEpisodeInput[]): Promise<Publication[]> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const out: Publication[] = [];
    for (const ep of episodes) {
      const r = await c.query(
        `insert into publications(project_id, episode_no, title, body_md, source_chapter_ids)
         values($1,$2,$3,$4,$5::uuid[])
         on conflict(project_id, episode_no) do update set
           title=excluded.title,
           body_md=excluded.body_md,
           source_chapter_ids=excluded.source_chapter_ids,
           updated_at=now()
         returning *`,
        [projectId, ep.episode_no, ep.title, ep.body_md, ep.source_chapter_ids],
      );
      out.push(r.rows[0]);
    }
    await c.query('commit');
    return out.sort((a, b) => a.episode_no - b.episode_no);
  } catch (e) {
    await c.query('rollback');
    throw e;
  } finally {
    c.release();
  }
}

export async function listPublicBooks(): Promise<PublicBook[]> {
  return (
    await pool.query(
      `select p.id, p.name,
              count(pub.id)::int as episode_count,
              min(pub.published_at)::text as first_published_at,
              max(pub.updated_at)::text as last_updated_at,
              coalesce(sum(char_length(pub.body_md)),0)::int as total_chars
       from projects p
       join publications pub on pub.project_id = p.id
       where p.status='active'
       group by p.id, p.name
       order by max(pub.updated_at) desc, p.created_at desc`,
    )
  ).rows;
}

export async function getPublicBook(projectId: string): Promise<PublicBook | null> {
  return (
    await pool.query(
      `select p.id, p.name,
              count(pub.id)::int as episode_count,
              min(pub.published_at)::text as first_published_at,
              max(pub.updated_at)::text as last_updated_at,
              coalesce(sum(char_length(pub.body_md)),0)::int as total_chars
       from projects p
       join publications pub on pub.project_id = p.id
       where p.status='active' and p.id=$1
       group by p.id, p.name`,
      [projectId],
    )
  ).rows[0] ?? null;
}

export async function getPublicEpisode(projectId: string, episodeNo: number): Promise<Publication | null> {
  return (
    await pool.query(
      `select * from publications
       where project_id=$1 and episode_no=$2
       order by episode_no`,
      [projectId, episodeNo],
    )
  ).rows[0] ?? null;
}

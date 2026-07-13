import { pool } from '@/lib/db';
import { getProject, type Project } from '@/lib/repos/projects';
import { listVolumes } from '@/lib/repos/structure';
import { listChapters, type Chapter } from '@/lib/repos/chapters';

// 匯出（API Gap 2 / SPEC P-4）：md＝讀者向全書（排除封存，同清單頁行為）；
// json＝異機還原用整包備份（不過濾封存——備份要完整，供對帳）。

/** 全書 markdown：# 書名 → ## 卷（依序，未分卷章殿後）→ ### 第N章 標題 + 大綱引言 + 正文。 */
export async function buildProjectMarkdown(projectId: string): Promise<{ project: Project; md: string } | null> {
  const project = await getProject(projectId);
  if (!project) return null;
  const volumes = await listVolumes(projectId);
  const chapters = await listChapters(projectId);

  const byVolume = new Map<string, Chapter[]>();
  const noVolume: Chapter[] = [];
  for (const ch of chapters) {
    if (ch.volume_id) {
      const arr = byVolume.get(ch.volume_id) ?? [];
      arr.push(ch);
      byVolume.set(ch.volume_id, arr);
    } else {
      noVolume.push(ch);
    }
  }

  const renderChapter = (ch: Chapter): string => {
    const parts = [`### 第${ch.display_no}章 ${ch.title}`];
    if (ch.outline_md.trim()) parts.push(`> 大綱：${ch.outline_md}`);
    parts.push(ch.body_md);
    return parts.join('\n\n');
  };

  const sections = [`# ${project.name}`];
  for (const v of volumes) sections.push([`## ${v.title}`, ...(byVolume.get(v.id) ?? []).map(renderChapter)].join('\n\n'));
  if (noVolume.length) sections.push([`## （未分卷）`, ...noVolume.map(renderChapter)].join('\n\n'));

  return { project, md: sections.join('\n\n') + '\n' };
}

/** 整包 JSON 備份：project + volumes + 全部章（含封存）+ 全部卡（含封存，含全部事實）+ 伏筆帳本。 */
export async function buildProjectExport(projectId: string) {
  const project = await getProject(projectId);
  if (!project) return null;

  const volumes = await listVolumes(projectId);

  const chapters = (
    await pool.query(
      `select *, row_number() over (order by sort_key)::int as display_no
       from chapters where project_id=$1 order by sort_key`,
      [projectId],
    )
  ).rows;

  const cardRows = (await pool.query(`select * from cards where project_id=$1 order by type, title`, [projectId])).rows;
  const factRows = (
    await pool.query(
      `select cf.* from card_facts cf join cards c on c.id=cf.card_id where c.project_id=$1 order by c.id, cf.sort_key`,
      [projectId],
    )
  ).rows;
  const factsByCard = new Map<string, any[]>();
  for (const f of factRows) {
    const arr = factsByCard.get(f.card_id) ?? [];
    arr.push(f);
    factsByCard.set(f.card_id, arr);
  }
  const cards = cardRows.map((c) => ({ ...c, facts: factsByCard.get(c.id) ?? [] }));

  const foreshadows = (await pool.query(`select * from foreshadows where project_id=$1 order by name`, [projectId])).rows;
  const foreshadowRefs = (
    await pool.query(
      `select fr.* from foreshadow_refs fr join foreshadows f on f.id=fr.foreshadow_id
       where f.project_id=$1 order by fr.chapter_id, fr.beat_no`,
      [projectId],
    )
  ).rows;

  return { project, volumes, chapters, cards, foreshadows, foreshadow_refs: foreshadowRefs };
}

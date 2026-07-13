import { pool } from '@/lib/db';
import { between } from '@/lib/sort-key';

// 卷/組層（S-1：volume→group 可選巢狀；顯示名由 projects.params.level_labels 決定）
export type Volume = {
  id: string; project_id: string; sort_key: string; kind: 'volume' | 'group';
  parent_id: string | null; title: string;
};

export async function createVolume(x: {
  projectId: string; title: string; kind?: 'volume' | 'group'; parentId?: string | null;
}): Promise<Volume> {
  const tail = (
    await pool.query(
      `select sort_key::float8 as k from volumes where project_id=$1 and coalesce(parent_id::text,'')=coalesce($2,'')
       order by sort_key desc limit 1`,
      [x.projectId, x.parentId ?? ''],
    )
  ).rows[0]?.k ?? null;
  const r = await pool.query(
    `insert into volumes(project_id, sort_key, kind, parent_id, title) values($1,$2,$3,$4,$5) returning *`,
    [x.projectId, between(tail, null), x.kind ?? 'volume', x.parentId ?? null, x.title],
  );
  return r.rows[0];
}

export async function listVolumes(projectId: string): Promise<Volume[]> {
  return (await pool.query(`select * from volumes where project_id=$1 order by sort_key`, [projectId])).rows;
}

export async function renameVolume(id: string, title: string): Promise<void> {
  await pool.query(`update volumes set title=$2 where id=$1`, [id, title]);
}

export async function deleteVolume(id: string): Promise<boolean> {
  // 有章掛著就不准刪（先搬走），維持引用完整
  const used = (await pool.query(`select 1 from chapters where volume_id=$1 limit 1`, [id])).rows[0];
  if (used) return false;
  await pool.query(`delete from volumes where id=$1`, [id]);
  return true;
}

import { pool } from '@/lib/db';

export type Project = { id: string; name: string; status: string; params: any; created_at: string };

export async function createProject(x: { name: string; lengthPlan?: unknown }): Promise<Project> {
  const r = await pool.query(
    `insert into projects(name, params) values($1, jsonb_build_object('length_plan', $2::jsonb)) returning *`,
    [x.name, JSON.stringify(x.lengthPlan ?? null)],
  );
  return r.rows[0];
}

export async function listProjects(): Promise<Project[]> {
  return (await pool.query(`select * from projects where status='active' order by created_at desc`)).rows;
}

export async function getProject(id: string): Promise<Project | null> {
  return (await pool.query(`select * from projects where id=$1`, [id])).rows[0] ?? null;
}

export async function updateProject(id: string, patch: { name?: string; params?: any }): Promise<void> {
  await pool.query(
    `update projects set name = coalesce($2, name), params = coalesce($3::jsonb, params) where id=$1`,
    [id, patch.name ?? null, patch.params ? JSON.stringify(patch.params) : null],
  );
}

export async function archiveProject(id: string): Promise<void> {
  // 封存不刪除（SPEC §18.4）：退出列表，資料保留可復原
  await pool.query(`update projects set status='archived' where id=$1`, [id]);
}

import { pool } from '@/lib/db';

// 批次工作佇列（M1 簡版）：夜間批次由 agent 走 API 分批打；本表只記帳＋進度，不含排程器。

export type JobProgress = { done: number; total: number; current?: string };
export type Job = {
  id: string; project_id: string; kind: string; params: any;
  status: 'pending' | 'running' | 'done' | 'failed';
  progress: JobProgress | Record<string, never>; result: any; at: string;
};

export async function createJob(x: { projectId: string; kind: string; params: any }): Promise<Job> {
  const r = await pool.query(
    `insert into jobs(project_id, kind, params) values($1,$2,$3::jsonb) returning *`,
    [x.projectId, x.kind, JSON.stringify(x.params)],
  );
  return r.rows[0];
}

export async function getJob(id: string): Promise<Job | null> {
  return (await pool.query(`select * from jobs where id=$1`, [id])).rows[0] ?? null;
}

export async function setRunning(id: string): Promise<void> {
  await pool.query(`update jobs set status='running' where id=$1`, [id]);
}

export async function updateProgress(id: string, progress: JobProgress): Promise<void> {
  await pool.query(`update jobs set progress=$2::jsonb where id=$1`, [id, JSON.stringify(progress)]);
}

export async function finishJob(id: string, status: 'done' | 'failed', result: any): Promise<void> {
  await pool.query(`update jobs set status=$2, result=$3::jsonb where id=$1`, [id, status, JSON.stringify(result)]);
}

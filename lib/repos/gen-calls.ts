import { pool } from '@/lib/db';

// PROMPT 稽核軌跡（API Gap 3）：gen_calls.meta 已存 system/user prompt（各截 20000 字，見 draft-beat.ts /
// generate route）。列表拿掉這兩個大欄位（避免一次拖一堆長 prompt），詳情才給全量供回放。
export type GenCall = {
  id: string; project_id: string | null; mode: string;
  prompt_tokens: number | null; output_tokens: number | null; ms: number | null;
  meta: any; at: string;
};

function stripPrompts(meta: any): any {
  if (!meta || typeof meta !== 'object') return meta;
  const { system, user, ...rest } = meta;
  return rest;
}

export async function listGenCalls(projectId: string, limit = 20): Promise<GenCall[]> {
  const r = await pool.query(
    `select id, project_id, mode, prompt_tokens, output_tokens, ms, meta, at
     from gen_calls where project_id=$1 order by at desc limit $2`,
    [projectId, limit],
  );
  return r.rows.map((row) => ({ ...row, meta: stripPrompts(row.meta) }));
}

export async function getGenCall(id: string): Promise<GenCall | null> {
  return (await pool.query(`select * from gen_calls where id=$1`, [id])).rows[0] ?? null;
}

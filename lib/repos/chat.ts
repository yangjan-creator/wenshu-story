import { pool } from '@/lib/db';

// 一專案一預設對話 session（M1 dock；多 session 管理延後見 Plan 06 SPEC「延後」欄）。
export type ChatMessage = {
  id: string; session_id: string; role: 'user' | 'ai';
  text: string; context: any; proposal_ids: string[]; at: string;
};

async function getOrCreateSession(projectId: string): Promise<string> {
  const r = await pool.query(`select id from chat_sessions where project_id=$1 order by at limit 1`, [projectId]);
  if (r.rows[0]) return r.rows[0].id;
  const c = await pool.query(`insert into chat_sessions(project_id) values($1) returning id`, [projectId]);
  return c.rows[0].id;
}

export async function appendMessage(x: {
  projectId: string; role: 'user' | 'ai'; text: string; context?: any; proposalIds?: string[];
}): Promise<ChatMessage> {
  const sessionId = await getOrCreateSession(x.projectId);
  const r = await pool.query(
    `insert into chat_messages(session_id, role, text, context, proposal_ids) values($1,$2,$3,$4::jsonb,$5) returning *`,
    [sessionId, x.role, x.text, JSON.stringify(x.context ?? {}), x.proposalIds ?? []],
  );
  return r.rows[0];
}

export async function listRecentMessages(projectId: string, limit = 50): Promise<ChatMessage[]> {
  const sessionId = await getOrCreateSession(projectId);
  const r = await pool.query(`select * from chat_messages where session_id=$1 order by at desc limit $2`, [sessionId, limit]);
  return r.rows.reverse(); // 回前端要時序正序
}

import { pool } from '@/lib/db';

export async function getSetting<T = any>(key: string): Promise<T | null> {
  const r = await pool.query(`select value from settings where key=$1`, [key]);
  return r.rows[0]?.value ?? null;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await pool.query(
    `insert into settings(key, value, updated_at) values($1, $2::jsonb, now())
     on conflict (key) do update set value=$2::jsonb, updated_at=now()`,
    [key, JSON.stringify(value)],
  );
}

// 模型選擇（SPEC §6.3.3 模型分級）：後台選定 > env 預設
// checker（SPEC_原子事實治理 §5）：一致性審查站用模型，預設同 lite（可獨立覆寫）。
export type ModelChoice = { main: string; lite: string; checker: string };

export async function getModels(): Promise<ModelChoice> {
  const saved = await getSetting<Partial<ModelChoice>>('models');
  const lite = saved?.lite || process.env.GEMINI_MODEL_LITE || 'gemini-3.5-flash-lite';
  return {
    main: saved?.main || process.env.GEMINI_MODEL || 'gemini-3.5-flash',
    lite,
    checker: saved?.checker || lite,
  };
}

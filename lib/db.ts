import { Pool } from 'pg';

// TLS 原則：Railway 部署用私網 internal URL（無需 ssl、不出公網）；本地 docker 同。
// 若未來必須走公網連線，用 CA 驗證（ssl:{ca}），絕不停用憑證驗證。
declare global {
  // eslint-disable-next-line no-var
  var _storyPool: Pool | undefined;
}

export const pool =
  global._storyPool ?? new Pool({ connectionString: process.env.DATABASE_URL });

if (!global._storyPool) global._storyPool = pool;

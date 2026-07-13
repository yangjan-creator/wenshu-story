import { pool } from '@/lib/db';

export async function GET() {
  try {
    await pool.query('select 1');
    return Response.json({ status: 'healthy', checks: { db: 'ok' } });
  } catch {
    return Response.json({ status: 'unhealthy', checks: { db: 'fail' } }, { status: 503 });
  }
}

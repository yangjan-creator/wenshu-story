// STORY migration runner：migrations/*.sql 依檔名序執行，_migrations 表記帳，冪等。
// TLS：Railway 上一律用私網 internal URL（postgres.railway.internal，不出公網）→ 無需 ssl；
// 本地 docker 也無需。絕不設 rejectUnauthorized:false（MITM 破口）。
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.join(process.cwd(), 'migrations');
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
await client.query('create table if not exists _migrations(name text primary key, at timestamptz default now())');
const done = new Set((await client.query('select name from _migrations')).rows.map((r) => r.name));
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
  if (done.has(f)) continue;
  const sql = fs.readFileSync(path.join(dir, f), 'utf8');
  try {
    await client.query('begin');
    await client.query(sql);
    await client.query('insert into _migrations(name) values($1)', [f]);
    await client.query('commit');
    console.log('applied', f);
  } catch (e) {
    await client.query('rollback');
    console.error('FAILED', f, e.message);
    process.exit(1);
  }
}
await client.end();
console.log('migrations ok');

import { describe, it, expect } from 'vitest';
import { execSync } from 'child_process';
import pg from 'pg';

const url = process.env.DATABASE_URL ?? 'postgres://story:story@localhost:55434/story';

describe('migrations', () => {
  it('applies idempotently and creates core tables', async () => {
    execSync('node scripts/migrate.mjs', { env: { ...process.env, DATABASE_URL: url } });
    execSync('node scripts/migrate.mjs', { env: { ...process.env, DATABASE_URL: url } }); // 二跑不炸＝冪等
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    const r = await c.query(
      `select table_name from information_schema.tables
       where table_schema='public' and table_name = any($1)`,
      [['projects', 'cards', 'card_facts', 'chapters', 'volumes', 'proposals', 'revisions', 'chunks', 'foreshadows', 'events']],
    );
    await c.end();
    expect(r.rows.length).toBe(10);
  });
});

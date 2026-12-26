import '../env.js';
import pg from 'pg';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Postgres returns bigint/numeric as strings; our counts fit in a JS number.
pg.types.setTypeParser(20, (v) => Number(v));

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/twiggy',
  max: Number(process.env.PG_POOL ?? 10),
  ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined,
});

export type Q = Pick<pg.PoolClient, 'query'>;

export async function q<T = any>(sql: string, params: unknown[] = [], c: Q = pool): Promise<T[]> {
  const r = await c.query(sql, params as any[]);
  return r.rows as T[];
}

export async function one<T = any>(sql: string, params: unknown[] = [], c: Q = pool): Promise<T | undefined> {
  return (await q<T>(sql, params, c))[0];
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export async function migrate() {
  const here = dirname(fileURLToPath(import.meta.url));
  // schema.sql sits next to this file in src/, and is copied next to it in dist/.
  const sql = readFileSync(join(here, 'schema.sql'), 'utf8');
  await pool.query(sql);
}

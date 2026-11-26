import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { seedBase } from './testing/fixtures';
import { createTestDatabase } from './testing/postgres';

const doc = readFileSync(`${import.meta.dirname}/../../../docs/sql-exercises.md`, 'utf8');
const sections = [...doc.matchAll(/^## (\d)\. (.+)\n[\s\S]*?```sql\n([\s\S]*?)```/gm)].map((m) => ({
  n: Number(m[1]),
  title: m[2] ?? '',
  sql: m[3] ?? '',
}));

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: pg.Pool;

beforeAll(async () => {
  db = await createTestDatabase(inject('pgAdminUrl'));
  pool = new pg.Pool({ connectionString: db.url });
  pool.on('error', () => undefined);
  const seed = await seedBase(pool);
  // One succeeded delivery with two attempts, one stuck delivery, one event nobody subscribed to.
  const ev2 = await pool.query<{ id: string }>(
    `INSERT INTO events (source_id, raw_body, event_type) VALUES ($1, '\\x7b7d', 'user.created') RETURNING id`,
    [seed.sourceId],
  );
  await pool.query(
    `INSERT INTO deliveries (event_id, endpoint_id, status, attempt_count, attempt_limit, next_attempt_at) VALUES ($1, $2, 'succeeded', 2, 8, NULL)`,
    [seed.eventId, seed.endpointId],
  );
  await pool.query(
    `INSERT INTO deliveries (event_id, endpoint_id, status, attempt_count, attempt_limit, locked_until)
     SELECT $1, $2, 'processing', 1, 8, now() - interval '5 minutes'`,
    [ev2.rows[0]?.id, seed.endpointId],
  );
  await pool.query(
    `INSERT INTO events (source_id, raw_body, event_type) VALUES ($1, '\\x7b7d', 'orphan.type')`,
    [seed.sourceId],
  );
  await pool.query(
    `INSERT INTO delivery_attempts (delivery_id, attempt_number, trigger, request_started_at, response_status, duration_ms)
     SELECT id, n, 'initial', now() - interval '1 minute' * (3 - n), CASE n WHEN 1 THEN 503 ELSE 200 END, 40 * n
       FROM deliveries, generate_series(1, 2) n WHERE status = 'succeeded'`,
  );
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

type Rows = pg.QueryResult<Record<string, unknown>>;
const expected: Record<number, (res: Rows) => void> = {
  1: (res) => {
    expect(res.rows[0]).toMatchObject({ name: 'e', finished: '1', success_pct: '100.0' });
  },
  2: (res) => {
    expect(res.rowCount).toBe(1);
  },
  3: (res) => {
    expect(res.rows.map((r) => r.gap !== null)).toEqual([false, true]);
  },
  4: (res) => {
    expect(res.rows).toEqual([{ event_type: 'orphan.type', events: '1' }]);
  },
  5: (res) => {
    expect(res.rows[0]).toMatchObject({ name: 'e', attempts: '1' });
  },
};

describe('docs/sql-exercises.md', () => {
  it('has five exercises', () => {
    expect(sections.map((s) => s.n)).toEqual([1, 2, 3, 4, 5]);
  });

  it.each([1, 2, 3, 4, 5])('exercise %i runs and answers sensibly', async (n) => {
    const s = sections.find((x) => x.n === n);
    const res = await pool.query<Record<string, unknown>>(s?.sql ?? '');
    expect(expected[n]).toBeTypeOf('function');
    expected[n]?.(res);
  });
});

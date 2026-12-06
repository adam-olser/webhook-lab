import pg from 'pg';
import { z } from 'zod';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { seedBase, type Seed } from '../testing/fixtures';
import { createTestDatabase } from '../testing/postgres';
import { withTx } from '../tx';
import { dailyEventsAllowed, hasRoom } from './limits';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: pg.Pool;
let seed: Seed;

beforeAll(async () => {
  db = await createTestDatabase(inject('pgAdminUrl'));
  pool = new pg.Pool({ connectionString: db.url });
  pool.on('error', () => undefined);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});
beforeEach(async () => {
  seed = await seedBase(pool); // one source, one endpoint
});

const one = async (sql: string, params: unknown[] = []) =>
  z.object({ id: z.string() }).parse((await pool.query(sql, params)).rows[0]).id;
const addSource = (userId: string, key: string) =>
  one(`INSERT INTO sources (user_id, name, ingest_key) VALUES ($1,'s',$2) RETURNING id`, [
    userId,
    key,
  ]);
const addEvent = (sourceId: string, hoursAgo = 0) =>
  pool.query(
    `INSERT INTO events (source_id, raw_body, received_at)
     VALUES ($1, ''::bytea, now() - make_interval(hours => $2))`,
    [sourceId, hoursAgo],
  );
const room = (kind: 'sources' | 'endpoints' | 'api_keys', max: number) =>
  withTx(pool, (tx) => hasRoom(tx, seed.userId, kind, max));

describe('hasRoom', () => {
  it('is true below the cap and false at it', async () => {
    expect(await room('sources', 2)).toBe(true); // the seed has one source
    await addSource(seed.userId, 'k2');
    expect(await room('sources', 2)).toBe(false);
  });

  it('does not count an archived source or a revoked key', async () => {
    await pool.query('UPDATE sources SET archived_at = now()');
    expect(await room('sources', 1)).toBe(true);
    await pool.query(
      `INSERT INTO api_keys (user_id, name, prefix, key_hash, revoked_at)
       VALUES ($1,'k','p','h', now())`,
      [seed.userId],
    );
    expect(await room('api_keys', 1)).toBe(true);
  });

  it('counts endpoints too', async () => {
    expect(await room('endpoints', 1)).toBe(false);
    expect(await room('endpoints', 2)).toBe(true);
  });

  it('never says no to the operator account', async () => {
    await pool.query('UPDATE users SET unlimited = true');
    expect(await room('sources', 1)).toBe(true);
  });

  it('is exact when many requests race for the last places', async () => {
    const create = (i: number) =>
      withTx(pool, async (tx) => {
        if (!(await hasRoom(tx, seed.userId, 'sources', 4))) return false;
        await addSourceIn(tx, `race-${String(i)}`);
        return true;
      });
    const addSourceIn = (tx: pg.PoolClient, key: string) =>
      tx.query(`INSERT INTO sources (user_id, name, ingest_key) VALUES ($1,'s',$2)`, [
        seed.userId,
        key,
      ]);
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => create(i)));
    expect(results.filter(Boolean)).toHaveLength(3); // 1 from the seed + 3 = the cap of 4
  });
});

describe('dailyEventsAllowed', () => {
  it('counts the last 24 hours across all of the account sources', async () => {
    const second = await addSource(seed.userId, 'k2');
    await addEvent(seed.sourceId);
    await addEvent(second);
    await addEvent(seed.sourceId, 30); // too old to count
    // the seed has one event of its own, so three count
    expect(await dailyEventsAllowed(pool, seed.sourceId, 4)).toBe(true);
    expect(await dailyEventsAllowed(pool, seed.sourceId, 3)).toBe(false);
  });

  it('does not count another account', async () => {
    const other = await one(`INSERT INTO users (email) VALUES ('o@example.com') RETURNING id`);
    await addEvent(await addSource(other, 'ko'));
    expect(await dailyEventsAllowed(pool, seed.sourceId, 2)).toBe(true);
  });

  it('never says no to the operator account', async () => {
    await addEvent(seed.sourceId);
    await pool.query('UPDATE users SET unlimited = true');
    expect(await dailyEventsAllowed(pool, seed.sourceId, 2)).toBe(true); // two events already
  });
});

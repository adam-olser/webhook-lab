import pg from 'pg';
import { z } from 'zod';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { seedBase, type Seed } from '../testing/fixtures';
import { createTestDatabase } from '../testing/postgres';
import { withTx } from '../tx';
import { deleteAccount } from './accounts';
import { purgeOldEvents, scheduleDeliveries } from './deliveries';
import { insertOutbox } from './outbox';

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
  seed = await seedBase(pool); // one account with a source, an endpoint, a subscription, an event
});

const n = async (table: string, where = 'true') =>
  z
    .object({ n: z.coerce.number() })
    .parse((await pool.query(`SELECT count(*) AS n FROM ${table} WHERE ${where}`)).rows[0]).n;
const ageEvents = (days: number) =>
  pool.query(`UPDATE events SET received_at = now() - make_interval(days => $1)`, [days]);

/** Gives the account one finished delivery with an attempt, and an outbox message for it. */
async function withHistory() {
  const [deliveryId] = await scheduleDeliveries(pool, seed.eventId, [seed.endpointId], 8);
  if (deliveryId === undefined) throw new Error('no delivery');
  await pool.query(`UPDATE deliveries SET status = 'succeeded' WHERE id = $1`, [deliveryId]);
  await pool.query(
    `INSERT INTO delivery_attempts (delivery_id, attempt_number, trigger, request_started_at)
     VALUES ($1, 1, 'initial', now())`,
    [deliveryId],
  );
  await insertOutbox(pool, [deliveryId]);
}

describe('retention by account', () => {
  it('keeps the operator account for the long period and a limited one for the short', async () => {
    await ageEvents(10);
    expect(await purgeOldEvents(pool, 30, 7)).toBe(1); // a limited account: 10 days is too old
    await pool.query(`INSERT INTO events (source_id, raw_body) VALUES ($1, '')`, [seed.sourceId]);
    await ageEvents(10);
    await pool.query('UPDATE users SET unlimited = true');
    expect(await purgeOldEvents(pool, 30, 7)).toBe(0); // the operator: 10 days is fine
    await ageEvents(40);
    expect(await purgeOldEvents(pool, 30, 7)).toBe(1);
  });
});

describe('deleteAccount', () => {
  const run = (userId: string) => withTx(pool, (tx) => deleteAccount(tx, userId));

  it('removes the account and everything under it', async () => {
    await withHistory();
    await pool.query(
      `INSERT INTO api_keys (user_id, name, prefix, key_hash) VALUES ($1,'k','p','h')`,
      [seed.userId],
    );
    await pool.query(
      `INSERT INTO user_identities (user_id, provider, subject) VALUES ($1,'github','1')`,
      [seed.userId],
    );
    expect(await run(seed.userId)).toBe('deleted');
    for (const table of [
      'users',
      'sources',
      'endpoints',
      'subscriptions',
      'events',
      'deliveries',
      'delivery_attempts',
      'outbox_messages',
      'api_keys',
      'user_identities',
    ])
      expect([table, await n(table)]).toEqual([table, 0]);
  });

  it('leaves every other account alone', async () => {
    const other = z
      .object({ id: z.string() })
      .parse(
        (await pool.query(`INSERT INTO users (email) VALUES ('o@example.com') RETURNING id`))
          .rows[0],
      ).id;
    const src = z
      .object({ id: z.string() })
      .parse(
        (
          await pool.query(
            `INSERT INTO sources (user_id, name, ingest_key) VALUES ($1,'s','ko') RETURNING id`,
            [other],
          )
        ).rows[0],
      ).id;
    await pool.query(`INSERT INTO events (source_id, raw_body) VALUES ($1, '')`, [src]);
    await withHistory();
    await run(seed.userId);
    expect(await n('users')).toBe(1);
    expect(await n('sources')).toBe(1);
    expect(await n('events')).toBe(1);
  });

  it('refuses the operator account and an account that is not there', async () => {
    await pool.query('UPDATE users SET unlimited = true');
    expect(await run(seed.userId)).toBe('protected');
    expect(await n('users')).toBe(1);
    expect(await run('00000000-0000-4000-8000-000000000000')).toBe('missing');
  });
});

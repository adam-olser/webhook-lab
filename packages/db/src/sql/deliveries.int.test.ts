import { eventIdSchema, type DeliveryId } from '@webhook-lab/core';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { seedBase, type Seed } from '../testing/fixtures';
import { createTestDatabase } from '../testing/postgres';
import {
  claimDelivery,
  dueDeliveryIds,
  recordAttempt,
  purgeOldEvents,
  replayDelivery,
  scheduleDeliveries,
  type AttemptRecord,
} from './deliveries';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: pg.Pool;
let seed: Seed;

beforeAll(async () => {
  db = await createTestDatabase(inject('pgAdminUrl'));
  pool = new pg.Pool({ connectionString: db.url, max: 12 });
  // DROP DATABASE ... FORCE may kill idle clients before they finish closing.
  pool.on('error', () => undefined);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});
beforeEach(async () => {
  seed = await seedBase(pool);
});

const attempt: AttemptRecord = {
  startedAt: new Date(),
  finishedAt: new Date(),
  responseStatus: 200,
  durationMs: 5,
};
const newDelivery = async (limit = 8): Promise<DeliveryId> => {
  const [id] = await scheduleDeliveries(pool, seed.eventId, [seed.endpointId], limit);
  if (!id) throw new Error('no delivery');
  return id;
};
const row = async (id: string) =>
  (await pool.query('SELECT * FROM deliveries WHERE id = $1', [id])).rows[0] as Record<
    string,
    unknown
  >;

describe('claim', () => {
  it('claims a due delivery, bumps the count and sets a lease', async () => {
    const id = await newDelivery();
    expect(await claimDelivery(pool, id)).toEqual({
      kind: 'claimed',
      attemptNumber: 1,
      attemptLimit: 8,
      trigger: 'initial',
    });
    expect(await row(id)).toMatchObject({ status: 'processing', attempt_count: 1 });
  });

  it('test 7: ten parallel claims, exactly one wins', async () => {
    const id = await newDelivery();
    const results = await Promise.all(Array.from({ length: 10 }, () => claimDelivery(pool, id)));
    expect(results.filter((r) => r.kind === 'claimed')).toHaveLength(1);
    expect((await row(id)).attempt_count).toBe(1);
  });

  it('does not claim a delivery that is not due yet', async () => {
    const id = await newDelivery();
    await pool.query(`UPDATE deliveries SET next_attempt_at = now() + interval '1 hour'`);
    expect(await claimDelivery(pool, id)).toEqual({ kind: 'unavailable' });
  });

  it('takes over an expired lease and bumps the count', async () => {
    const id = await newDelivery();
    await claimDelivery(pool, id);
    expect(await claimDelivery(pool, id)).toEqual({ kind: 'unavailable' });
    await pool.query(`UPDATE deliveries SET locked_until = now() - interval '1 second'`);
    expect(await claimDelivery(pool, id)).toMatchObject({ kind: 'claimed', attemptNumber: 2 });
  });

  it('test 3: a worker that keeps dying ends in failed at the limit', async () => {
    const id = await newDelivery(3);
    for (let n = 1; n <= 3; n++) {
      expect(await claimDelivery(pool, id)).toMatchObject({ kind: 'claimed', attemptNumber: n });
      await pool.query(`UPDATE deliveries SET locked_until = now() - interval '1 second'`);
    }
    expect(await claimDelivery(pool, id)).toEqual({ kind: 'exhausted' });
    expect(await row(id)).toMatchObject({ status: 'failed', attempt_count: 3 });
    expect(await claimDelivery(pool, id)).toEqual({ kind: 'unavailable' });
  });
});

describe('record', () => {
  it('success marks succeeded and stores the attempt', async () => {
    const id = await newDelivery();
    await claimDelivery(pool, id);
    expect(
      await recordAttempt(pool, { id, attemptNumber: 1, trigger: 'initial' }, attempt, {
        next: 'succeeded',
      }),
    ).toBe(true);
    expect(await row(id)).toMatchObject({ status: 'succeeded', locked_until: null });
    const n = await pool.query(
      'SELECT count(*)::int AS n FROM delivery_attempts WHERE delivery_id = $1',
      [id],
    );
    expect(n.rows[0]).toEqual({ n: 1 });
  });

  it('retry goes back to pending, due in the future, trigger retry', async () => {
    const id = await newDelivery();
    await claimDelivery(pool, id);
    await recordAttempt(pool, { id, attemptNumber: 1, trigger: 'initial' }, attempt, {
      next: 'pending',
      nextAttemptInMs: 60_000,
    });
    expect(await row(id)).toMatchObject({ status: 'pending', pending_trigger: 'retry' });
    expect(await dueDeliveryIds(pool, 10)).toEqual([]);
    await pool.query(`UPDATE deliveries SET next_attempt_at = now() - interval '1 second'`);
    expect(await dueDeliveryIds(pool, 10)).toEqual([id]);
  });

  it('a stale worker (count mismatch) is rejected', async () => {
    const id = await newDelivery();
    await claimDelivery(pool, id);
    await pool.query(`UPDATE deliveries SET locked_until = now() - interval '1 second'`);
    await claimDelivery(pool, id);
    expect(
      await recordAttempt(pool, { id, attemptNumber: 1, trigger: 'initial' }, attempt, {
        next: 'succeeded',
      }),
    ).toBe(false);
    expect((await row(id)).status).toBe('processing');
  });

  it('endpoint gone deactivates the endpoint', async () => {
    const id = await newDelivery();
    await claimDelivery(pool, id);
    await recordAttempt(pool, { id, attemptNumber: 1, trigger: 'initial' }, attempt, {
      next: 'failed',
      reason: 'gone_410',
      deactivateEndpoint: true,
    });
    const e = await pool.query('SELECT is_active, disabled_reason FROM endpoints');
    expect(e.rows[0]).toEqual({ is_active: false, disabled_reason: 'gone_410' });
  });
});

describe('replay', () => {
  it('test 2: an exhausted delivery gets a fresh budget and exactly that many more attempts', async () => {
    const id = await newDelivery(2);
    for (let n = 1; n <= 2; n++) {
      await claimDelivery(pool, id);
      await pool.query(`UPDATE deliveries SET locked_until = now() - interval '1 second'`);
    }
    expect(await claimDelivery(pool, id)).toEqual({ kind: 'exhausted' });

    expect(await replayDelivery(pool, id, 2)).toBe(true);
    expect(await row(id)).toMatchObject({
      status: 'pending',
      attempt_limit: 4,
      pending_trigger: 'replay',
    });
    for (let n = 3; n <= 4; n++) {
      expect(await claimDelivery(pool, id)).toMatchObject({
        kind: 'claimed',
        attemptNumber: n,
        trigger: 'replay',
      });
      await pool.query(`UPDATE deliveries SET locked_until = now() - interval '1 second'`);
    }
    expect(await claimDelivery(pool, id)).toEqual({ kind: 'exhausted' });
  });

  it('rejects replay of a pending or processing delivery', async () => {
    const id = await newDelivery();
    expect(await replayDelivery(pool, id, 8)).toBe(false);
    await claimDelivery(pool, id);
    expect(await replayDelivery(pool, id, 8)).toBe(false);
  });
});

describe('scheduleDeliveries', () => {
  it('is idempotent per (event, endpoint)', async () => {
    await newDelivery();
    expect(await scheduleDeliveries(pool, seed.eventId, [seed.endpointId], 8)).toEqual([]);
  });
});

describe('retention', () => {
  it('purges old finished history and keeps recent events and anything in flight', async () => {
    const done = await newDelivery();
    await claimDelivery(pool, done);
    await recordAttempt(pool, { id: done, attemptNumber: 1, trigger: 'initial' }, attempt, {
      next: 'succeeded',
    });
    await pool.query(`UPDATE events SET received_at = now() - interval '40 days'`);
    const inFlight = await pool.query<{ id: string }>(
      `INSERT INTO events (source_id, raw_body, received_at) VALUES ($1, '\\x7b7d', now() - interval '40 days') RETURNING id`,
      [seed.sourceId],
    );
    await scheduleDeliveries(pool, eventIdSchema.parse(inFlight.rows[0]?.id), [seed.endpointId], 8); // pending: kept
    const recent = await pool.query(
      `INSERT INTO events (source_id, raw_body) VALUES ($1, '\\x7b7d')`,
      [seed.sourceId],
    );
    expect(recent.rowCount).toBe(1);

    expect(await purgeOldEvents(pool, 30, 7)).toBe(1);
    const left = await pool.query<{ n: string }>(`SELECT (SELECT count(*) FROM events) AS n`);
    expect(left.rows[0]?.n).toBe('2');
    const attempts = await pool.query<{ n: string }>(`SELECT count(*) AS n FROM delivery_attempts`);
    expect(attempts.rows[0]?.n).toBe('0');
  });
});

import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  encryptSecret,
  eventIdSchema,
  type DeliveryId,
  type Queue,
} from '../../packages/core/src/index';
import {
  claimDelivery,
  dispatchOutbox,
  insertOutbox,
  scheduleDeliveries,
} from '../../packages/db/src/index';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { seedBase, type Seed } from '../../packages/db/src/testing/fixtures';
import { createTestDatabase } from '../../packages/db/src/testing/postgres';
import { buildApp } from '../../apps/api/src/app';
import { createUndiciSender } from '../../apps/worker/src/http/sender';
import { processDelivery, type WorkerDeps } from '../../apps/worker/src/process-delivery';
import { dispatchOnce } from '../../apps/worker/src/dispatcher';
import { sweepOnce } from '../../apps/worker/src/sweeper';

/** Crash-point matrix (plan §4.4): the assertion is "at least once", never "exactly once". */
const KEY = Buffer.alloc(32, 4);
const hits: IncomingMessage['headers'][] = [];
const receiver = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    hits.push(req.headers);
    res.writeHead(200).end();
  });
});

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: pg.Pool;
let seed: Seed;
const jobs: DeliveryId[] = [];
let redisDown = false;
const queue: Queue = {
  enqueue: (id) => {
    if (redisDown) return Promise.reject(new Error('redis down'));
    jobs.push(id);
    return Promise.resolve();
  },
};
const deps = (): WorkerDeps => ({
  pool,
  queue,
  send: createUndiciSender({ allowPrivate: true }),
  policy: { baseMs: 30_000, capMs: 3_600_000, retryAfterMaxMs: 3_600_000 },
  random: () => 1,
  encryptionKey: KEY,
  config: { DELIVERY_TIMEOUT_MS: 5000 },
  log: () => undefined,
});
const expire = () =>
  pool.query(
    `UPDATE deliveries SET locked_until = now() - interval '1 second' WHERE status = 'processing'`,
  );
const row = async (id: string) =>
  (
    await pool.query<{ status: string; attempt_count: number }>(
      'SELECT status, attempt_count FROM deliveries WHERE id = $1',
      [id],
    )
  ).rows[0];

beforeAll(async () => {
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
  db = await createTestDatabase(inject('pgAdminUrl'));
  pool = new pg.Pool({ connectionString: db.url, max: 20 });
  pool.on('error', () => undefined);
});
afterAll(async () => {
  receiver.close();
  await pool.end();
  await db.drop();
});
beforeEach(async () => {
  hits.length = 0;
  jobs.length = 0;
  await pool.query('TRUNCATE outbox_messages');
  redisDown = false;
  const url = `http://127.0.0.1:${String((receiver.address() as AddressInfo).port)}/hook`;
  seed = await seedBase(pool, url, encryptSecret('whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', KEY));
});
const unpublished = async () =>
  Number(
    (
      await pool.query<{ n: string }>(
        `SELECT count(*) AS n FROM outbox_messages WHERE published_at IS NULL`,
      )
    ).rows[0]?.n,
  );
const first = <T>(xs: readonly T[]): T => {
  const x = xs[0];
  if (x === undefined) throw new Error('expected one element');
  return x;
};
const newDelivery = async (limit = 8) => {
  const id = first(await scheduleDeliveries(pool, seed.eventId, [seed.endpointId], limit));
  return id;
};

describe('crash points', () => {
  it('after claim, before send: the lease expires and the sweeper finishes the delivery', async () => {
    const id = await newDelivery();
    await claimDelivery(pool, id); // the worker dies here
    expect(await sweepOnce({ pool, queue })).toBe(0); // lease still held
    await expire();
    expect(await sweepOnce({ pool, queue })).toBe(1);
    await processDelivery(deps(), id);
    expect(await row(id)).toEqual({ status: 'succeeded', attempt_count: 2 });
    expect(hits).toHaveLength(1);
  });

  it('after send, before record: the retry resends with the same webhook-id (at least once)', async () => {
    const id = await newDelivery();
    await claimDelivery(pool, id);
    await deps().send({
      url: `http://127.0.0.1:${String((receiver.address() as AddressInfo).port)}/hook`,
      body: Buffer.from('{}'),
      contentType: undefined,
      headers: { 'webhook-id': id },
      timeoutMs: 5000,
    });
    await expire(); // the worker dies after the request, before recording
    await processDelivery(deps(), id);
    expect(await row(id)).toEqual({ status: 'succeeded', attempt_count: 2 });
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(new Set(hits.map((h) => h['webhook-id'])).size).toBe(1);
  });

  it('after record, before enqueue of the retry: the outbox dispatcher recovers it', async () => {
    const id = await newDelivery();
    await pool.query(`UPDATE endpoints SET target_url = 'http://127.0.0.1:1/x'`);
    redisDown = true; // the delayed enqueue fails after the attempt was recorded
    await processDelivery(deps(), id); // does not throw: the announcement is in the outbox
    expect((await row(id))?.status).toBe('pending');
    expect(await unpublished()).toBe(1);

    redisDown = false;
    expect(await dispatchOnce({ pool, queue })).toBe(1);
    expect(jobs).toEqual([id]);
    expect(await unpublished()).toBe(0);
    expect(await dispatchOnce({ pool, queue })).toBe(0); // published rows are not re-sent
  });

  it('after record, before enqueue: the sweeper also recovers it once due', async () => {
    const id = await newDelivery();
    await pool.query(`UPDATE endpoints SET target_url = 'http://127.0.0.1:1/x'`);
    redisDown = true;
    await processDelivery(deps(), id);
    await pool.query(`UPDATE deliveries SET next_attempt_at = now() - interval '1 second'`);
    redisDown = false;
    expect(await sweepOnce({ pool, queue })).toBe(1);
    expect(jobs).toEqual([id]);
  });

  it('a crash between enqueue and commit re-publishes: duplicates are harmless', async () => {
    const id = await newDelivery();
    await pool.query(
      `INSERT INTO outbox_messages (message_type, payload) VALUES ('enqueue_delivery', jsonb_build_object('deliveryId', $1::text))`,
      [id],
    );
    await expect(
      dispatchOutbox(pool, (d) => {
        jobs.push(d); // enqueued ...
        return Promise.reject(new Error('crash before commit')); // ... but the transaction never commits
      }),
    ).rejects.toThrow('crash before commit');
    expect(await unpublished()).toBe(1);
    expect(await dispatchOnce({ pool, queue })).toBe(1);
    expect(jobs).toEqual([id, id]);
    await processDelivery(deps(), id);
    await processDelivery(deps(), id); // the second job finds nothing to claim
    expect(await row(id)).toEqual({ status: 'succeeded', attempt_count: 1 });
    expect(hits).toHaveLength(1);
  });

  it('concurrent dispatchers take disjoint batches (SKIP LOCKED)', async () => {
    const ids: DeliveryId[] = [];
    for (let n = 0; n < 20; n++) {
      const ev = await pool.query<{ id: string }>(
        `INSERT INTO events (source_id, raw_body) VALUES ($1, '\\x7b7d') RETURNING id`,
        [seed.sourceId],
      );
      const id = first(
        await scheduleDeliveries(pool, eventIdSchema.parse(ev.rows[0]?.id), [seed.endpointId], 8),
      );
      ids.push(id);
    }
    await insertOutbox(pool, ids);
    const counts = await Promise.all([1, 2, 3, 4].map(() => dispatchOnce({ pool, queue }, 5)));
    expect(counts.reduce((a, b) => a + b, 0)).toBe(20);
    expect(new Set(jobs).size).toBe(20);
    expect(jobs).toHaveLength(20);
  });

  it('test 9: Redis down during ingest answers 202, and the sweeper delivers after Redis returns', async () => {
    const app = buildApp({
      pool,
      queue,
      encryptionKey: KEY,
      apiKeyPepper: 'p'.repeat(32),
      config: {
        LOG_LEVEL: 'silent',
        INGRESS_BODY_LIMIT_BYTES: 1000,
        DELIVERY_MAX_ATTEMPTS: 8,
        ALLOW_PRIVATE_DESTINATIONS: true,
        LIMIT_SOURCES: 1000,
        LIMIT_ENDPOINTS: 1000,
        LIMIT_API_KEYS: 1000,
        LIMIT_EVENTS_PER_DAY: 1_000_000,
      },
    });
    redisDown = true;
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/ingest/ingest-key',
      headers: { 'content-type': 'application/json' },
      payload: '{"a":1}',
    });
    expect(res.statusCode).toBe(202);
    expect(jobs).toHaveLength(0);
    redisDown = false;
    expect(await sweepOnce({ pool, queue })).toBe(1);
    const id = first(jobs);
    await processDelivery(deps(), id);
    expect((await row(id))?.status).toBe('succeeded');
    await app.close();
  });

  it('test 10: a stale job for the same delivery never blocks the sweeper (unique job ids)', async () => {
    const id = await newDelivery();
    await sweepOnce({ pool, queue });
    await sweepOnce({ pool, queue });
    expect(jobs).toEqual([id, id]);
  });
});

describe('three workers', () => {
  it('thirty deliveries and a duplicated job storm end with every delivery succeeded once per claim', async () => {
    const ids: DeliveryId[] = [];
    for (let n = 0; n < 30; n++) {
      const ev = await pool.query<{ id: string }>(
        `INSERT INTO events (source_id, raw_body) VALUES ($1, '\\x7b7d') RETURNING id`,
        [seed.sourceId],
      );
      const id = first(
        await scheduleDeliveries(pool, eventIdSchema.parse(ev.rows[0]?.id), [seed.endpointId], 8),
      );
      ids.push(id);
    }
    // Every delivery is enqueued three times and handled by three concurrent workers.
    const jobsToRun = ids.flatMap((id) => [id, id, id]);
    const worker = async () => {
      for (let job = jobsToRun.pop(); job !== undefined; job = jobsToRun.pop())
        await processDelivery(deps(), job);
    };
    await Promise.all([worker(), worker(), worker()]);
    const r = await pool.query<{ status: string; attempt_count: number }>(
      `SELECT status, attempt_count FROM deliveries WHERE id = ANY($1)`,
      [ids],
    );
    expect(r.rows.every((x) => x.status === 'succeeded' && x.attempt_count === 1)).toBe(true);
    expect(hits).toHaveLength(30); // the claim made duplicate jobs harmless
  });
});

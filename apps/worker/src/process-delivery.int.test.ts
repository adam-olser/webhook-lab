import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { encryptSecret, verifyWebhook, type DeliveryId, type Queue } from '@webhook-lab/core';
import { scheduleDeliveries } from '@webhook-lab/db';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { seedBase, type Seed } from '../../../packages/db/src/testing/fixtures';
import { createTestDatabase } from '../../../packages/db/src/testing/postgres';
import { createUndiciSender } from './http/sender';
import { processDelivery, type WorkerDeps } from './process-delivery';
import { sweepOnce } from './sweeper';

const KEY = Buffer.alloc(32, 5);
const SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';

interface Hit {
  headers: IncomingMessage['headers'];
  body: Buffer;
}
const hits: Hit[] = [];
let script: number[] = [];
const receiver = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    hits.push({ headers: req.headers, body: Buffer.concat(chunks) });
    res.writeHead(script.shift() ?? 200).end('body');
  });
});

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: pg.Pool;
let seed: Seed;
let url: string;
const enqueued: { id: string; opts?: { delayMs?: number; jobId?: string } | undefined }[] = [];
const queue: Queue = {
  enqueue: (id, opts) => {
    enqueued.push({ id, opts });
    return Promise.resolve();
  },
};
const deps = (allowPrivate: boolean): WorkerDeps => ({
  pool,
  queue,
  send: createUndiciSender({ allowPrivate }),
  policy: { baseMs: 30_000, capMs: 3_600_000, retryAfterMaxMs: 3_600_000 },
  random: () => 1,
  encryptionKey: KEY,
  config: { DELIVERY_TIMEOUT_MS: 5000 },
  log: () => undefined,
});

beforeAll(async () => {
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${String((receiver.address() as AddressInfo).port)}/hook`;
  db = await createTestDatabase(inject('pgAdminUrl'));
  pool = new pg.Pool({ connectionString: db.url });
  pool.on('error', () => undefined);
});
afterAll(async () => {
  receiver.close();
  await pool.end();
  await db.drop();
});
beforeEach(async () => {
  hits.length = 0;
  enqueued.length = 0;
  script = [];
  seed = await seedBase(pool, url, encryptSecret(SECRET, KEY));
});

const newDelivery = async (): Promise<DeliveryId> => {
  const [id] = await scheduleDeliveries(pool, seed.eventId, [seed.endpointId], 3);
  if (!id) throw new Error('no delivery');
  return id;
};
const state = async (id: string) =>
  (
    await pool.query<{ status: string; attempt_count: number }>(
      'SELECT status, attempt_count FROM deliveries WHERE id = $1',
      [id],
    )
  ).rows[0];

describe('processDelivery', () => {
  it('sends a verifiable Standard Webhooks signature and a stable webhook-id', async () => {
    const id = await newDelivery();
    await processDelivery(deps(true), id);
    const hit = hits[0];
    expect(hit?.headers['webhook-id']).toBe(id);
    const h = hit?.headers ?? {};
    expect(
      verifyWebhook({
        secrets: [SECRET],
        headers: {
          'webhook-id': String(h['webhook-id']),
          'webhook-timestamp': String(h['webhook-timestamp']),
          'webhook-signature': String(h['webhook-signature']),
        },
        body: hit?.body ?? Buffer.alloc(0),
        nowSec: Math.floor(Date.now() / 1000),
      }),
    ).toEqual({ ok: true });
  });

  it('retries a 503 with backoff and succeeds with the same webhook-id', async () => {
    const id = await newDelivery();
    script = [503, 200];
    await processDelivery(deps(true), id);
    expect(await state(id)).toEqual({ status: 'pending', attempt_count: 1 });
    expect(enqueued).toEqual([{ id, opts: { delayMs: 30_000 } }]);

    await pool.query(`UPDATE deliveries SET next_attempt_at = now() - interval '1 second'`);
    await processDelivery(deps(true), id);
    expect(await state(id)).toEqual({ status: 'succeeded', attempt_count: 2 });
    expect(hits.map((x) => x.headers['webhook-id'])).toEqual([id, id]);
    const attempts = await pool.query(
      `SELECT attempt_number, trigger, response_status FROM delivery_attempts ORDER BY attempt_number`,
    );
    expect(attempts.rows).toEqual([
      { attempt_number: 1, trigger: 'initial', response_status: 503 },
      { attempt_number: 2, trigger: 'retry', response_status: 200 },
    ]);
  });

  it('fails permanently on a 400 without retrying', async () => {
    const id = await newDelivery();
    script = [400];
    await processDelivery(deps(true), id);
    expect(await state(id)).toEqual({ status: 'failed', attempt_count: 1 });
    expect(enqueued).toEqual([]);
  });

  it('fails at the attempt limit after repeated 500s', async () => {
    const id = await newDelivery();
    script = [500, 500, 500];
    for (let n = 0; n < 3; n++) {
      await pool.query(
        `UPDATE deliveries SET next_attempt_at = now() - interval '1 second' WHERE status = 'pending'`,
      );
      await processDelivery(deps(true), id);
    }
    expect(await state(id)).toEqual({ status: 'failed', attempt_count: 3 });
  });

  it('410 fails the delivery and deactivates the endpoint', async () => {
    const id = await newDelivery();
    script = [410];
    await processDelivery(deps(true), id);
    expect(await state(id)).toEqual({ status: 'failed', attempt_count: 1 });
    const e = await pool.query('SELECT is_active, disabled_reason FROM endpoints');
    expect(e.rows[0]).toEqual({ is_active: false, disabled_reason: 'gone_410' });
  });

  it('test 12: an endpoint disabled before the claim cancels the delivery with no request', async () => {
    const id = await newDelivery();
    await pool.query('UPDATE endpoints SET is_active = false');
    await processDelivery(deps(true), id);
    expect(hits).toHaveLength(0);
    expect((await state(id))?.status).toBe('cancelled');
  });

  it('test 4: loopback is blocked at send time and recorded, with no request made', async () => {
    const id = await newDelivery();
    await processDelivery(deps(false), id);
    expect(hits).toHaveLength(0);
    expect((await state(id))?.status).toBe('failed');
    const a = await pool.query('SELECT error_category FROM delivery_attempts');
    expect(a.rows[0]).toEqual({ error_category: 'blocked_ssrf' });
  });

  it('test 4: a hostname that resolves to loopback is blocked too', async () => {
    const port = new URL(url).port;
    await pool.query('UPDATE endpoints SET target_url = $1', [`http://localhost:${port}/hook`]);
    const id = await newDelivery();
    await processDelivery(deps(false), id);
    expect(hits).toHaveLength(0);
    const a = await pool.query('SELECT error_category FROM delivery_attempts');
    expect(a.rows[0]).toEqual({ error_category: 'blocked_ssrf' });
  });

  it('never follows redirects: a 302 is a retryable failure', async () => {
    const id = await newDelivery();
    script = [302];
    await processDelivery(deps(true), id);
    expect(hits).toHaveLength(1);
    expect((await state(id))?.status).toBe('pending');
  });

  it('an unreachable endpoint is a retryable connect error, not a thrown exception', async () => {
    await pool.query(`UPDATE endpoints SET target_url = 'http://127.0.0.1:1/hook'`);
    const id = await newDelivery();
    await processDelivery(deps(true), id);
    expect((await state(id))?.status).toBe('pending');
    const a = await pool.query('SELECT error_category FROM delivery_attempts');
    expect(a.rows[0]).toEqual({ error_category: 'connect' });
  });
});

describe('sweeper', () => {
  it('enqueues due deliveries with unique job ids on every sweep', async () => {
    const id = await newDelivery();
    expect(await sweepOnce({ pool, queue })).toBe(1);
    expect(await sweepOnce({ pool, queue })).toBe(1);
    const [a, b] = enqueued;
    expect(a?.id).toBe(id);
    expect(a?.opts?.jobId).not.toBe(b?.opts?.jobId);
  });
  it('picks up a delivery whose lease expired', async () => {
    const id = await newDelivery();
    await pool.query(
      `UPDATE deliveries SET status = 'processing', attempt_count = 1, locked_until = now() - interval '1 second'`,
    );
    expect(await sweepOnce({ pool, queue })).toBe(1);
    expect(enqueued[0]?.id).toBe(id);
  });
  it('ignores deliveries that are not due', async () => {
    await newDelivery();
    await pool.query(`UPDATE deliveries SET next_attempt_at = now() + interval '1 hour'`);
    expect(await sweepOnce({ pool, queue })).toBe(0);
  });
});

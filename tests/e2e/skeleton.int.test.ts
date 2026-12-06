import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { encryptSecret } from '../../packages/core/src/index';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { seedBase } from '../../packages/db/src/testing/fixtures';
import { createTestDatabase } from '../../packages/db/src/testing/postgres';
import { buildApp } from '../../apps/api/src/app';
import { createBullQueue } from '../../apps/api/src/queue';
import { createUndiciSender } from '../../apps/worker/src/http/sender';
import { processDelivery } from '../../apps/worker/src/process-delivery';
import { startConsumer } from '../../apps/worker/src/queue';

const KEY = Buffer.alloc(32, 3);
const SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';

interface Received {
  headers: IncomingMessage['headers'];
  body: Buffer;
}

describe('walking skeleton: ingest, delivery, attempt, succeeded', () => {
  const received: Received[] = [];
  const receiver = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      received.push({ headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(200).end('ok');
    });
  });
  let db: Awaited<ReturnType<typeof createTestDatabase>>;
  let pool: pg.Pool;
  let close: () => Promise<void>;
  let app: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
    const port = (receiver.address() as AddressInfo).port;
    db = await createTestDatabase(inject('pgAdminUrl'));
    pool = new pg.Pool({ connectionString: db.url });
    pool.on('error', () => undefined);
    await seedBase(pool, `http://127.0.0.1:${String(port)}/hook`, encryptSecret(SECRET, KEY));

    const redis = new URL(inject('redisUrl'));
    const connection = { host: redis.hostname, port: Number(redis.port) };
    const queue = createBullQueue(connection);
    const deps = {
      pool,
      queue,
      send: createUndiciSender({ allowPrivate: true }),
      encryptionKey: KEY,
      apiKeyPepper: 'p'.repeat(32),
      policy: { baseMs: 30_000, capMs: 3_600_000, retryAfterMaxMs: 3_600_000 },
      random: () => 1,
      config: { DELIVERY_TIMEOUT_MS: 5000 },
      log: () => undefined,
    };
    const consumer = startConsumer(connection, (id) => processDelivery(deps, id));
    app = buildApp({
      pool,
      queue,
      encryptionKey: KEY,
      apiKeyPepper: 'p'.repeat(32),
      config: {
        LOG_LEVEL: 'silent',
        INGRESS_BODY_LIMIT_BYTES: 1_048_576,
        DELIVERY_MAX_ATTEMPTS: 8,
        ALLOW_PRIVATE_DESTINATIONS: false,
        LIMIT_SOURCES: 1000,
        LIMIT_ENDPOINTS: 1000,
        LIMIT_API_KEYS: 1000,
        LIMIT_EVENTS_PER_DAY: 1_000_000,
      },
    });
    close = async () => {
      await consumer.close();
      await queue.close();
      await app.close();
      receiver.close();
      await pool.end();
      await db.drop();
    };
  });
  afterAll(async () => {
    await close();
  });

  it('delivers an ingested event and records one succeeded attempt', async () => {
    const body = '{"type":"invoice.paid","n":1}';
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/ingest/ingest-key',
      headers: { 'content-type': 'application/json' },
      payload: body,
    });
    expect(res.statusCode).toBe(202);

    await vi.waitFor(
      async () => {
        const r = await pool.query(`SELECT status FROM deliveries`);
        expect(r.rows[0]).toEqual({ status: 'succeeded' });
      },
      { timeout: 15_000, interval: 100 },
    );

    const delivery = await pool.query<{ id: string; attempt_count: number }>(
      `SELECT id, attempt_count FROM deliveries`,
    );
    const attempts = await pool.query(`SELECT response_status, trigger FROM delivery_attempts`);
    expect(delivery.rows[0]?.attempt_count).toBe(1);
    expect(attempts.rows).toEqual([{ response_status: 200, trigger: 'initial' }]);
    expect(received).toHaveLength(1);
    expect(received[0]?.body.toString()).toBe(body);
    expect(received[0]?.headers['webhook-id']).toBe(delivery.rows[0]?.id);
  });

  it('answers 404 for an unknown ingest key', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/ingest/nope', payload: '{}' });
    expect(res.statusCode).toBe(404);
  });
});

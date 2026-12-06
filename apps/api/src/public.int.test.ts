import { type Queue, sourceIdSchema } from '@webhook-lab/core';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createTestDatabase } from '../../../packages/db/src/testing/postgres';
import { buildApp } from './app';

const PEPPER = 'p'.repeat(32);
const queue: Queue = { enqueue: () => Promise.resolve() };
let db: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: pg.Pool;
let publicId: string;
let app: ReturnType<typeof buildApp>;

const config = {
  LOG_LEVEL: 'silent',
  INGRESS_BODY_LIMIT_BYTES: 1_000_000,
  DELIVERY_MAX_ATTEMPTS: 8,
  ALLOW_PRIVATE_DESTINATIONS: false,
  LIMIT_SOURCES: 1000,
  LIMIT_ENDPOINTS: 1000,
  LIMIT_API_KEYS: 1000,
  LIMIT_EVENTS_PER_DAY: 1_000_000,
} as const;
const make = (publicSourceIds: string[], limits?: { public: number }) =>
  buildApp({
    pool,
    queue,
    encryptionKey: Buffer.alloc(32, 1),
    apiKeyPepper: PEPPER,
    config,
    publicSourceIds: publicSourceIds.map((i) => sourceIdSchema.parse(i)),
    ...(limits ? { limits: { ingest: 600, management: 300, ...limits } } : {}),
  });

async function one(sql: string, params: unknown[] = []): Promise<string> {
  const row = (await pool.query(sql, params)).rows[0] as { id: string } | undefined;
  if (!row) throw new Error('insert returned no row');
  return row.id;
}

/** A public source and a private one, both fanning out to one endpoint with a secret URL. */
beforeAll(async () => {
  db = await createTestDatabase(inject('pgAdminUrl'));
  pool = new pg.Pool({ connectionString: db.url });
  pool.on('error', () => undefined);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});
afterEach(async () => {
  await app.close();
});
beforeEach(async () => {
  await pool.query('TRUNCATE users CASCADE');
  const user = await one(`INSERT INTO users (email) VALUES ('o@example.com') RETURNING id`);
  publicId = await one(
    `INSERT INTO sources (user_id, name, ingest_key) VALUES ($1, 'qr-studio', 'INGEST-SECRET-PUB') RETURNING id`,
    [user],
  );
  const privateId = await one(
    `INSERT INTO sources (user_id, name, ingest_key) VALUES ($1, 'private-src', 'INGEST-SECRET-PRIV') RETURNING id`,
    [user],
  );
  const endpoint = await one(
    `INSERT INTO endpoints (user_id, name, target_url, signing_secret_encrypted)
     VALUES ($1, 'worker-a', 'https://secret-host.example/hook', 'v1:SIGSECRET') RETURNING id`,
    [user],
  );
  const event = async (source: string, type: string, ageMin: number) =>
    one(
      `INSERT INTO events (source_id, event_type, raw_body, payload, headers, received_at)
       VALUES ($1, $2, '\\x7b7d', '{"secret":"PAYLOAD-SECRET"}', '{"authorization":"HEADER-SECRET"}',
               now() - make_interval(mins => $3)) RETURNING id`,
      [source, type, ageMin],
    );
  const delivery = async (ev: string, status: string, attempts: number[]) => {
    const d = await one(
      `INSERT INTO deliveries (event_id, endpoint_id, status, attempt_count, attempt_limit, last_error)
       VALUES ($1, $2, $3, $4, 8, 'connect to secret-host.example failed') RETURNING id`,
      [ev, endpoint, status, attempts.length],
    );
    for (const [i, code] of attempts.entries()) {
      await pool.query(
        `INSERT INTO delivery_attempts (delivery_id, attempt_number, trigger, request_started_at, response_status, duration_ms)
         VALUES ($1, $2, 'initial', now() - interval '2 minutes', $3, 100)`,
        [d, i + 1, code === 0 ? null : code],
      );
    }
  };
  const e1 = await event(publicId, 'qr.generated', 10);
  const e2 = await event(publicId, 'qr.cache_hit', 5);
  const e3 = await event(privateId, 'private.event', 5);
  await delivery(e1, 'succeeded', [503, 200]);
  await delivery(e2, 'failed', [500]);
  await delivery(e3, 'succeeded', [200]);
  app = make([publicId]);
});

const get = (url: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url: `/api/v1/public${url}`, headers });

describe('public read-only API', () => {
  it('needs no credentials and counts only the public source', async () => {
    const res = await get('/overview');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      sources: [{ name: 'qr-studio' }],
      deliveries: { succeeded: 1, failed: 1 },
      events: { total: 2, last24h: 2 },
      latencyMs: { p50: 100 },
    });
  });

  it('lists recent events newest first with their fan-out, nothing else', async () => {
    const res = await get('/events');
    const items = res.json<{ items: { eventType: string; deliveries: unknown[] }[] }>().items;
    expect(items.map((i) => i.eventType)).toEqual(['qr.cache_hit', 'qr.generated']);
    expect(items[0]?.deliveries).toEqual([
      { endpoint: 'worker-a', status: 'failed', attemptCount: 1, attemptLimit: 8 },
    ]);
  });

  it('buckets events and attempts over time, with empty buckets filled in', async () => {
    const res = await get('/timeseries?window=1h');
    const body = res.json<{
      bucketSeconds: number;
      points: { t: string; events: number; ok: number; failed: number }[];
    }>();
    expect(body.bucketSeconds).toBe(60);
    expect(body.points.length).toBeGreaterThanOrEqual(60);
    const sum = (k: 'events' | 'ok' | 'failed') => body.points.reduce((n, p) => n + p[k], 0);
    expect({ events: sum('events'), ok: sum('ok'), failed: sum('failed') }).toEqual({
      events: 2,
      ok: 1,
      failed: 2,
    });
    expect((await get('/timeseries?window=99y')).statusCode).toBe(400);
  });

  it('never exposes credentials, bodies, headers, target URLs or the private source', async () => {
    const bodies = await Promise.all(
      ['/overview', '/events', '/timeseries?window=7d'].map(async (u) => (await get(u)).body),
    );
    const all = bodies.join('\n');
    const leaked = [
      'INGEST-SECRET',
      'SIGSECRET',
      'PAYLOAD-SECRET',
      'HEADER-SECRET',
      'secret-host',
      'private-src',
      'private.event',
      '"payload"',
      '"headers"',
      'targetUrl',
      'ingestKey',
      'lastError',
    ].filter((secret) => all.includes(secret));
    expect(leaked).toEqual([]);
  });

  it('truncates event types so a sender cannot publish a wall of text', async () => {
    await pool.query(
      `UPDATE events SET event_type = repeat('x', 5000) WHERE event_type = 'qr.generated'`,
    );
    const res = await get('/events');
    const lengths = res
      .json<{ items: { eventType: string }[] }>()
      .items.map((i) => i.eventType.length);
    expect(Math.max(...lengths)).toBeLessThanOrEqual(64);
  });

  it('is cacheable for a few seconds', async () => {
    expect((await get('/overview')).headers['cache-control']).toBe('public, max-age=5');
  });

  it('does not exist when no source is public', async () => {
    const off = make([]);
    const res = await off.inject({ method: 'GET', url: '/api/v1/public/overview' });
    expect(res.statusCode).toBe(404);
    await off.close();
  });

  it('is rate limited per client address, whatever Authorization header is sent', async () => {
    const limited = make([publicId], { public: 3 });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await limited.inject({
        method: 'GET',
        url: '/api/v1/public/overview',
        headers: { authorization: `Bearer whk_x_${String(i)}` },
      });
      codes.push(r.statusCode);
    }
    expect(codes).toEqual([200, 200, 200, 429, 429]);
    await limited.close();
  });
});

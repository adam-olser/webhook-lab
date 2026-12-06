import { encryptSecret, signWebhook, type Queue } from '@webhook-lab/core';
import { ingestEvent, withTx } from '@webhook-lab/db';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { seedBase, type Seed } from '../../../packages/db/src/testing/fixtures';
import { createTestDatabase } from '../../../packages/db/src/testing/postgres';
import { buildApp } from './app';
import { createApiMetrics } from './metrics';

const KEY = Buffer.alloc(32, 9);
const SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';
const INGEST_KEY = 'ingest-key';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: pg.Pool;
let seed: Seed;
let app: ReturnType<typeof buildApp>;
const apiMetrics = createApiMetrics();
const logs: string[] = [];
const enqueued: string[] = [];
let failEnqueue = false;
const queue: Queue = {
  enqueue: (id) => {
    if (failEnqueue) return Promise.reject(new Error('redis down'));
    enqueued.push(id);
    return Promise.resolve();
  },
};

beforeAll(async () => {
  db = await createTestDatabase(inject('pgAdminUrl'));
  pool = new pg.Pool({ connectionString: db.url });
  pool.on('error', () => undefined);
  app = buildApp({
    metrics: apiMetrics,
    pool,
    queue,
    encryptionKey: KEY,
    apiKeyPepper: 'p'.repeat(32),
    config: {
      LOG_LEVEL: 'info',
      INGRESS_BODY_LIMIT_BYTES: 1000,
      DELIVERY_MAX_ATTEMPTS: 8,
      ALLOW_PRIVATE_DESTINATIONS: false,
      LIMIT_SOURCES: 1000,
      LIMIT_ENDPOINTS: 1000,
      LIMIT_API_KEYS: 1000,
      LIMIT_EVENTS_PER_DAY: 1_000_000,
    },
    logStream: { write: (l) => void logs.push(l) },
  });
});
afterAll(async () => {
  await app.close();
  await pool.end();
  await db.drop();
});
beforeEach(async () => {
  logs.length = 0;
  enqueued.length = 0;
  failEnqueue = false;
  seed = await seedBase(pool);
  await pool.query('DELETE FROM events'); // start each test with no events
  await pool.query('TRUNCATE outbox_messages');
});

const sign = (id: string, body: string, ts = Math.floor(Date.now() / 1000)) => ({
  'webhook-id': id,
  'webhook-timestamp': String(ts),
  'webhook-signature': signWebhook(SECRET, id, ts, Buffer.from(body)),
});
const makeSigned = () =>
  pool.query(`UPDATE sources SET verify_secret_encrypted = $1`, [encryptSecret(SECRET, KEY)]);
const post = (body: string, headers: Record<string, string> = {}, key = INGEST_KEY) =>
  app.inject({
    method: 'POST',
    url: `/api/v1/ingest/${key}`,
    headers: { 'content-type': 'application/json', ...headers },
    payload: body,
  });
const count = async (table: string) =>
  Number((await pool.query<{ n: string }>(`SELECT count(*) AS n FROM ${table}`)).rows[0]?.n);

describe('ingest', () => {
  it('stores the event, schedules the delivery and enqueues after commit', async () => {
    const res = await post('{"type":"a.b"}');
    expect(res.statusCode).toBe(202);
    expect(await count('events')).toBe(1);
    expect(await count('deliveries')).toBe(1);
    expect(enqueued).toHaveLength(1);
    const e = await pool.query('SELECT event_type, payload FROM events');
    expect(e.rows[0]).toEqual({ event_type: 'a.b', payload: { type: 'a.b' } });
  });

  it('only schedules deliveries for subscriptions matching the event type', async () => {
    await pool.query(`UPDATE subscriptions SET event_type_filter = 'other.type'`);
    expect((await post('{"type":"a.b"}')).statusCode).toBe(202);
    expect(await count('events')).toBe(1);
    expect(await count('deliveries')).toBe(0);
  });

  it('returns 202 and keeps the delivery when the enqueue fails after commit (sweeper recovers)', async () => {
    failEnqueue = true;
    expect((await post('{}')).statusCode).toBe(202);
    expect(await count('deliveries')).toBe(1);
    // The announcement stays in the outbox until the dispatcher publishes it.
    const o = await pool.query('SELECT published_at FROM outbox_messages');
    expect(o.rows).toEqual([{ published_at: null }]);
  });

  it('marks the outbox row published after a successful fast-path enqueue', async () => {
    expect((await post('{}')).statusCode).toBe(202);
    const o = await pool.query<{ published_at: Date | null }>(
      'SELECT published_at FROM outbox_messages',
    );
    expect(o.rows).toHaveLength(1);
    expect(o.rows[0]?.published_at).toBeInstanceOf(Date);
  });

  it('404 for an unknown key, 415 for an unsupported type, 413 over the limit', async () => {
    expect((await post('{}', {}, 'nope')).statusCode).toBe(404);
    const bad = await app.inject({
      method: 'POST',
      url: `/api/v1/ingest/${INGEST_KEY}`,
      headers: { 'content-type': 'image/png' },
      payload: 'x',
    });
    expect(bad.statusCode).toBe(415);
    const big = await post('x'.repeat(2000));
    expect(big.statusCode).toBe(413);
    expect(big.json()).toMatchObject({ error: { code: 'PAYLOAD_TOO_LARGE' } });
    expect(await count('events')).toBe(0);
  });

  it('archived sources answer 404', async () => {
    await pool.query('UPDATE sources SET archived_at = now()');
    expect((await post('{}')).statusCode).toBe(404);
  });

  it('test 11: a \\u0000 JSON body is stored with payload NULL and raw bytes intact', async () => {
    const body = '{"a":"x\\u0000y"}';
    expect((await post(body)).statusCode).toBe(202);
    const r = await pool.query<{ payload: unknown; raw: string }>(
      `SELECT payload, convert_from(raw_body, 'UTF8') AS raw FROM events`,
    );
    expect(r.rows[0]).toEqual({ payload: null, raw: body });
  });

  it('test 8: a failure after the event insert leaves zero rows', async () => {
    await expect(
      withTx(pool, (tx) =>
        ingestEvent(tx, {
          sourceId: seed.sourceId,
          externalEventId: undefined,
          rawBody: Buffer.from('{}'),
          contentType: 'application/json',
          payload: {},
          eventType: undefined,
          headers: {},
          requestId: undefined,
          attemptLimit: -1, // violates deliveries_attempts_within_limit
        }),
      ),
    ).rejects.toThrow(/deliveries_attempts_within_limit/);
    expect(await count('events')).toBe(0);
    expect(await count('deliveries')).toBe(0);
  });
});

describe('signed sources', () => {
  beforeEach(makeSigned);

  it('rejects a missing, wrong or stale signature with 401 and stores nothing', async () => {
    const body = '{"type":"x"}';
    expect((await post(body)).statusCode).toBe(401);
    expect(
      (await post(body, { ...sign('msg_1', body), 'webhook-signature': 'v1,AAAA' })).statusCode,
    ).toBe(401);
    const stale = sign('msg_1', body, Math.floor(Date.now() / 1000) - 1000);
    expect((await post(body, stale)).statusCode).toBe(401);
    expect(await count('events')).toBe(0);
  });

  it('accepts a valid signature and trusts webhook-id as the external event id', async () => {
    const body = '{"type":"x"}';
    expect((await post(body, sign('msg_1', body))).statusCode).toBe(202);
    const r = await pool.query('SELECT external_event_id FROM events');
    expect(r.rows[0]).toEqual({ external_event_id: 'msg_1' });
  });

  it('test 6: concurrent duplicates give one event, one 202 and the rest 200 duplicate', async () => {
    const body = '{"type":"x"}';
    const results = await Promise.all(
      Array.from({ length: 10 }, () => post(body, sign('msg_dup', body))),
    );
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 202]);
    expect(await count('events')).toBe(1);
    expect(await count('deliveries')).toBe(1);
    expect(enqueued).toHaveLength(1);
    const dup = results.find((r) => r.statusCode === 200);
    expect(dup?.json()).toMatchObject({ duplicate: true });
  });

  it('accepts the previous secret during rotation', async () => {
    await pool.query(
      `UPDATE sources SET verify_secret_encrypted = $1, previous_verify_secret_encrypted = $2,
              previous_secret_expires_at = now() + interval '1 hour'`,
      [encryptSecret('whsec_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', KEY), encryptSecret(SECRET, KEY)],
    );
    const body = '{}';
    expect((await post(body, sign('msg_r', body))).statusCode).toBe(202);
  });
});

describe('unsigned sources', () => {
  it('test 14: an attacker-chosen webhook-id does not create a dedupe hit', async () => {
    expect((await post('{"n":1}', { 'webhook-id': 'chosen' })).statusCode).toBe(202);
    expect((await post('{"n":2}', { 'webhook-id': 'chosen' })).statusCode).toBe(202);
    expect(await count('events')).toBe(2);
    const r = await pool.query<{ external_event_id: string | null }>(
      'SELECT external_event_id FROM events',
    );
    expect(r.rows.every((x) => x.external_event_id === null)).toBe(true);
  });
});

describe('secrecy', () => {
  it('test 13: the ingest key and signature never reach the logs or events.headers', async () => {
    await makeSigned();
    const body = '{"type":"x"}';
    const h = sign('msg_s', body);
    await post(body, { ...h, authorization: 'Bearer top-secret-token' });
    failEnqueue = true;
    await post(body, sign('msg_s2', body));
    const out = logs.join('\n');
    expect(out).not.toContain(INGEST_KEY);
    expect(out).not.toContain(h['webhook-signature']);
    expect(out).not.toContain('top-secret-token');
    const stored = JSON.stringify((await pool.query('SELECT headers FROM events')).rows);
    expect(stored).not.toContain(h['webhook-signature']);
    expect(stored).not.toContain('top-secret-token');
    expect(stored).not.toContain('authorization');
  });
});

describe('operations', () => {
  it('reports readiness from the database', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/health/ready' });
    expect(res.statusCode).toBe(200);
  });

  it('counts ingest results and request durations for the metrics port', async () => {
    await post('{}');
    await post('{}', {}, 'nope');
    const out = await apiMetrics.registry.metrics();
    expect(out).toContain('webhooklab_ingest_total{result="accepted"}');
    expect(out).toContain('webhooklab_ingest_total{result="source_not_found"}');
    expect(out).toContain('webhooklab_http_request_duration_seconds_bucket');
    expect(out).not.toContain(INGEST_KEY); // route labels use the pattern, not the capability URL
  });
});

describe('rate limits', () => {
  it('answers 429 with the shared error shape once an ingest key exceeds its budget', async () => {
    const limited = buildApp({
      pool,
      queue,
      encryptionKey: KEY,
      apiKeyPepper: 'p'.repeat(32),
      limits: { ingest: 3, management: 300 },
      config: {
        LOG_LEVEL: 'silent',
        INGRESS_BODY_LIMIT_BYTES: 1000,
        DELIVERY_MAX_ATTEMPTS: 8,
        ALLOW_PRIVATE_DESTINATIONS: false,
        LIMIT_SOURCES: 1000,
        LIMIT_ENDPOINTS: 1000,
        LIMIT_API_KEYS: 1000,
        LIMIT_EVENTS_PER_DAY: 1_000_000,
      },
    });
    const send = (key: string) =>
      limited.inject({
        method: 'POST',
        url: `/api/v1/ingest/${key}`,
        headers: { 'content-type': 'application/json' },
        payload: '{}',
      });
    const codes = [];
    for (let n = 0; n < 5; n++) codes.push((await send(INGEST_KEY)).statusCode);
    expect(codes).toEqual([202, 202, 202, 429, 429]);
    expect((await send(INGEST_KEY)).json()).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    expect((await send('other-key')).statusCode).toBe(404); // a different key has its own budget
    await limited.close();
  });
});

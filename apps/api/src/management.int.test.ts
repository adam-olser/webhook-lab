import { endpointIdSchema, eventIdSchema, generateApiKey, type Queue } from '@webhook-lab/core';
import { createUserWithApiKey, scheduleDeliveries } from '@webhook-lab/db';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createTestDatabase } from '../../../packages/db/src/testing/postgres';
import { buildApp } from './app';

const PEPPER = 'p'.repeat(32);
let db: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: pg.Pool;
let app: ReturnType<typeof buildApp>;
let auth: Record<string, string>;
const enqueued: string[] = [];
const queue: Queue = {
  enqueue: (id) => {
    enqueued.push(id);
    return Promise.resolve();
  },
};

beforeAll(async () => {
  db = await createTestDatabase(inject('pgAdminUrl'));
  pool = new pg.Pool({ connectionString: db.url });
  pool.on('error', () => undefined);
  app = buildApp({
    pool,
    queue,
    encryptionKey: Buffer.alloc(32, 1),
    apiKeyPepper: PEPPER,
    config: {
      LOG_LEVEL: 'silent',
      INGRESS_BODY_LIMIT_BYTES: 1_000_000,
      DELIVERY_MAX_ATTEMPTS: 8,
      ALLOW_PRIVATE_DESTINATIONS: false,
      LIMIT_SOURCES: 1000,
      LIMIT_ENDPOINTS: 1000,
      LIMIT_API_KEYS: 1000,
      LIMIT_EVENTS_PER_DAY: 1_000_000,
    },
  });
});
afterAll(async () => {
  await app.close();
  await pool.end();
  await db.drop();
});
beforeEach(async () => {
  enqueued.length = 0;
  await pool.query('TRUNCATE users CASCADE');
  const k = generateApiKey(PEPPER);
  await createUserWithApiKey(pool, {
    email: 'me@example.com',
    keyName: 't',
    prefix: k.prefix,
    keyHash: k.hash,
  });
  auth = { authorization: `Bearer ${k.key}` };
});

const call = (
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: unknown,
  headers = auth,
) =>
  app.inject({
    method,
    url: `/api/v1${url}`,
    headers,
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
const create = async (path: string, body: unknown) =>
  (await call('POST', path, body)).json<Record<string, string>>();

describe('auth', () => {
  it.each([
    ['no header', {}],
    ['garbage', { authorization: 'Bearer nope' }],
    ['unknown key', { authorization: `Bearer ${generateApiKey(PEPPER).key}` }],
  ])('rejects %s with 401', async (_n, headers) => {
    const res = await call('GET', '/sources', undefined, headers);
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
  });
  it('rejects a revoked key', async () => {
    await pool.query('UPDATE api_keys SET revoked_at = now()');
    expect((await call('GET', '/sources')).statusCode).toBe(401);
  });
});

describe('sources and endpoints', () => {
  it('creates a signed source, returning the secret once', async () => {
    const s = await create('/sources', { name: 'stripe', signed: true });
    expect(s.verifySecret).toMatch(/^whsec_/);
    expect(s.signed).toBe(true);
    const again = (await call('GET', `/sources/${s.id ?? ''}`)).json<Record<string, unknown>>();
    expect(again).not.toHaveProperty('verifySecret');
    const stored = await pool.query<{ v: string }>(
      'SELECT verify_secret_encrypted AS v FROM sources',
    );
    expect(stored.rows[0]?.v.startsWith('v1:')).toBe(true);
  });

  it('validates input with the shared error shape', async () => {
    const res = await call('POST', '/sources', { name: '' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: { code: 'VALIDATION_ERROR' },
    });
  });

  it.each([
    'ftp://x.com/',
    'http://127.0.0.1/hook',
    'http://169.254.169.254/',
    'https://u:p@example.com/',
  ])('rejects target url %s', async (targetUrl) => {
    const res = await call('POST', '/endpoints', { name: 'e', targetUrl });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ error: { code: 'TARGET_URL_REJECTED' } });
  });

  it('creates an endpoint, rotates its secret and keeps the old one for a grace period', async () => {
    const e = await create('/endpoints', { name: 'e', targetUrl: 'https://example.com/hook' });
    expect(e.signingSecret).toMatch(/^whsec_/);
    const r = (await call('POST', `/endpoints/${e.id ?? ''}/rotate-secret`)).json<
      Record<string, string>
    >();
    expect(r.signingSecret).not.toBe(e.signingSecret);
    const row = await pool.query<{ prev: string | null; valid: boolean }>(
      'SELECT previous_signing_secret_encrypted AS prev, previous_secret_expires_at > now() AS valid FROM endpoints',
    );
    expect(row.rows[0]?.prev).not.toBeNull();
    expect(row.rows[0]?.valid).toBe(true);
  });

  it('archiving an endpoint cancels its pending deliveries', async () => {
    const s = await create('/sources', { name: 's' });
    const e = await create('/endpoints', { name: 'e', targetUrl: 'https://example.com/hook' });
    await call('PUT', `/sources/${s.id ?? ''}/subscriptions/${e.id ?? ''}`, {});
    const ev = await pool.query<{ id: string }>(
      `INSERT INTO events (source_id, raw_body) VALUES ($1, '\\x7b7d') RETURNING id`,
      [s.id],
    );
    await scheduleDeliveries(
      pool,
      eventIdSchema.parse(ev.rows[0]?.id),
      [endpointIdSchema.parse(e.id)],
      8,
    );
    expect((await call('DELETE', `/endpoints/${e.id ?? ''}`)).statusCode).toBe(204);
    const d = await pool.query('SELECT status FROM deliveries');
    expect(d.rows).toEqual([{ status: 'cancelled' }]);
    expect((await call('GET', `/endpoints/${e.id ?? ''}`)).statusCode).toBe(404);
  });

  it('users cannot see each other’s resources', async () => {
    const s = await create('/sources', { name: 'mine' });
    const other = generateApiKey(PEPPER);
    await createUserWithApiKey(pool, {
      email: 'other@example.com',
      keyName: 'o',
      prefix: other.prefix,
      keyHash: other.hash,
    });
    const theirs = { authorization: `Bearer ${other.key}` };
    expect((await call('GET', `/sources/${s.id ?? ''}`, undefined, theirs)).statusCode).toBe(404);
    expect(
      (await call('GET', '/sources', undefined, theirs)).json<{ items: unknown[] }>().items,
    ).toEqual([]);
  });

  it('subscription put is idempotent and delete removes it', async () => {
    const s = await create('/sources', { name: 's' });
    const e = await create('/endpoints', { name: 'e', targetUrl: 'https://example.com/hook' });
    const url = `/sources/${s.id ?? ''}/subscriptions/${e.id ?? ''}`;
    expect((await call('PUT', url, { eventTypeFilter: 'a.b' })).statusCode).toBe(200);
    expect((await call('PUT', url, { eventTypeFilter: 'c.d' })).json()).toMatchObject({
      eventTypeFilter: 'c.d',
    });
    expect((await call('DELETE', url)).statusCode).toBe(204);
    expect((await call('DELETE', url)).statusCode).toBe(404);
  });
});

describe('subscription ids', () => {
  it.each([
    ['empty ids', '/sources//subscriptions/'],
    ['one empty id', '/sources//subscriptions/00000000-0000-4000-8000-000000000000'],
    ['not uuids', '/sources/abc/subscriptions/def'],
  ])('rejects %s with 400 and creates nothing', async (_n, url) => {
    const res = await call('PUT', url, {});
    expect(res.statusCode).toBe(400);
    expect((await pool.query('SELECT 1 FROM subscriptions')).rowCount).toBe(0);
  });
});

describe('pagination, inspection and replay', () => {
  it('pages with an opaque cursor, newest first, without gaps or repeats', async () => {
    for (let n = 0; n < 5; n++) await create('/sources', { name: `s${String(n)}` });
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res = await call('GET', `/sources?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      const body = res.json<{ items: { name: string }[]; nextCursor: string | null }>();
      seen.push(...body.items.map((i) => i.name));
      cursor = body.nextCursor;
    } while (cursor);
    expect(seen).toEqual(['s4', 's3', 's2', 's1', 's0']);
    expect((await call('GET', '/sources?limit=500')).statusCode).toBe(400);
  });

  it('lists events and deliveries, shows attempts and replays a failed delivery', async () => {
    const s = await create('/sources', { name: 's' });
    const e = await create('/endpoints', { name: 'e', targetUrl: 'https://example.com/hook' });
    const ev = await pool.query<{ id: string }>(
      `INSERT INTO events (source_id, event_type, raw_body) VALUES ($1, 'x', '\\x7b7d') RETURNING id`,
      [s.id],
    );
    const eventId = eventIdSchema.parse(ev.rows[0]?.id);
    const [deliveryId = ''] = await scheduleDeliveries(
      pool,
      eventId,
      [endpointIdSchema.parse(e.id)],
      2,
    );
    await pool.query(
      `UPDATE deliveries SET status='failed', attempt_count=2, next_attempt_at=NULL`,
    );
    await pool.query(
      `INSERT INTO delivery_attempts (delivery_id, attempt_number, trigger, request_started_at, response_status) VALUES ($1,1,'initial',now(),503)`,
      [deliveryId],
    );

    expect((await call('GET', '/events')).json<{ items: unknown[] }>().items).toHaveLength(1);
    expect(
      (await call('GET', `/events/${eventId}/deliveries`)).json<{ items: unknown[] }>().items,
    ).toHaveLength(1);
    expect(
      (await call('GET', '/deliveries?status=failed')).json<{ items: unknown[] }>().items,
    ).toHaveLength(1);
    expect(
      (await call('GET', '/deliveries?status=pending')).json<{ items: unknown[] }>().items,
    ).toHaveLength(0);
    const attempts = (await call('GET', `/deliveries/${deliveryId}/attempts`)).json<{
      items: { responseStatus: number }[];
    }>();
    expect(attempts.items[0]?.responseStatus).toBe(503);
    expect((await call('GET', '/stats')).json()).toEqual({ deliveries: { failed: 1 } });

    const replay = await call('POST', `/deliveries/${deliveryId}/replay`);
    expect(replay.statusCode).toBe(202);
    expect(replay.json()).toMatchObject({ status: 'pending', attemptLimit: 10 });
    expect(enqueued).toEqual([deliveryId]);
    // The replay announcement committed with the state change and was marked published.
    const ob = await pool.query<{ published_at: Date | null }>(
      'SELECT published_at FROM outbox_messages',
    );
    expect(ob.rows[0]?.published_at).toBeInstanceOf(Date);
    expect((await call('POST', `/deliveries/${deliveryId}/replay`)).statusCode).toBe(409);
  });
});

describe('api keys', () => {
  it('creates a key that works, lists it without the secret, and revocation stops it', async () => {
    const made = (await call('POST', '/api-keys', { name: 'ci' })).json<{
      id: string;
      key: string;
    }>();
    expect(made.key).toMatch(/^whk_/);
    const fresh = { authorization: `Bearer ${made.key}` };
    expect((await call('GET', '/stats', undefined, fresh)).statusCode).toBe(200);

    const list = (await call('GET', '/api-keys')).json<{ items: Record<string, unknown>[] }>();
    expect(list.items.map((k) => k.name)).toContain('ci');
    expect(JSON.stringify(list)).not.toContain(made.key);

    expect((await call('DELETE', `/api-keys/${made.id}`)).statusCode).toBe(204);
    expect((await call('GET', '/stats', undefined, fresh)).statusCode).toBe(401);
    expect((await call('DELETE', `/api-keys/${made.id}`)).statusCode).toBe(404);
  });
});

describe('openapi', () => {
  it('serves the generated document, matching the committed snapshot', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/openapi.json' });
    expect(res.statusCode).toBe(200);
    await expect(JSON.stringify(res.json(), null, 2) + '\n').toMatchFileSnapshot('../openapi.json');
  });
});

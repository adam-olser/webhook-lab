import type { Queue } from '@webhook-lab/core';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { createTestDatabase } from '../../../packages/db/src/testing/postgres';
import { buildApp } from './app';

const queue: Queue = { enqueue: () => Promise.resolve() };
let db: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: pg.Pool;
let app: ReturnType<typeof buildApp>;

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

const make = (trustProxy: boolean) => {
  app = buildApp({
    pool,
    queue,
    encryptionKey: Buffer.alloc(32, 1),
    apiKeyPepper: 'p'.repeat(32),
    limits: { ingest: 600, management: 3 },
    trustProxy,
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
  return app;
};

const list = (headers: Record<string, string>) =>
  app.inject({ method: 'GET', url: '/api/v1/sources', remoteAddress: '10.0.0.1', headers });

async function codes(headersFor: (n: number) => Record<string, string>, count = 5) {
  const out: number[] = [];
  for (let n = 0; n < count; n++) out.push((await list(headersFor(n))).statusCode);
  return out;
}

describe('management rate limit', () => {
  it('is not bought back by sending a different Authorization header each time', async () => {
    make(false);
    expect(await codes((n) => ({ authorization: `Bearer whk_guess${String(n)}_x` }))).toEqual([
      401, 401, 401, 429, 429,
    ]);
  });
});

describe('behind a reverse proxy', () => {
  it('limits per forwarded client address when the proxy is trusted', async () => {
    make(true);
    expect(await codes(() => ({ 'x-forwarded-for': '203.0.113.1' }), 4)).toEqual([
      401, 401, 401, 429,
    ]);
    expect((await list({ 'x-forwarded-for': '203.0.113.2' })).statusCode).toBe(401);
  });

  it('ignores x-forwarded-for when it is not trusted, so a client cannot pick its bucket', async () => {
    make(false);
    expect(await codes((n) => ({ 'x-forwarded-for': `203.0.113.${String(n)}` }))).toEqual([
      401, 401, 401, 429, 429,
    ]);
  });
});

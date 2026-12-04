import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Queue } from '@webhook-lab/core';
import pg from 'pg';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';

const queue: Queue = { enqueue: () => Promise.resolve() };
const config = {
  LOG_LEVEL: 'silent',
  INGRESS_BODY_LIMIT_BYTES: 1_000_000,
  DELIVERY_MAX_ATTEMPTS: 8,
  ALLOW_PRIVATE_DESTINATIONS: false,
} as const;

let webRoot: string;
let app: ReturnType<typeof buildApp>;
// The pool connects lazily: these routes never touch the database.
const pool = new pg.Pool({ connectionString: 'postgres://unused@127.0.0.1:1/unused' });

beforeAll(() => {
  webRoot = mkdtempSync(join(tmpdir(), 'web-'));
  mkdirSync(join(webRoot, 'assets'));
  writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>Webhook Lab</title>');
  writeFileSync(join(webRoot, 'assets', 'app-abc123.js'), 'console.log(1)');
});
afterEach(async () => {
  await app.close();
});

const make = (withWeb: boolean) => {
  app = buildApp({
    pool,
    queue,
    encryptionKey: Buffer.alloc(32, 1),
    apiKeyPepper: 'p'.repeat(32),
    config,
    ...(withWeb ? { webRoot } : {}),
  });
  return app;
};

describe('serving the web build', () => {
  it('serves index.html at / and revalidates it', async () => {
    const res = await make(true).inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('Webhook Lab');
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it('serves hashed assets as immutable', async () => {
    const res = await make(true).inject({ method: 'GET', url: '/assets/app-abc123.js' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toContain('immutable');
  });

  it('keeps the API routes and answers unknown /api paths with a JSON 404', async () => {
    const live = await make(true).inject({ method: 'GET', url: '/api/v1/health/live' });
    expect(live.json()).toEqual({ status: 'ok' });
    const missing = await app.inject({ method: 'GET', url: '/api/v1/nope' });
    expect(missing.statusCode).toBe(404);
    expect(missing.headers['content-type']).toContain('application/json');
  });

  it('serves nothing when no web root is configured', async () => {
    const res = await make(false).inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(404);
  });
});

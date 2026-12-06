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
  LIMIT_SOURCES: 1000,
  LIMIT_ENDPOINTS: 1000,
  LIMIT_API_KEYS: 1000,
  LIMIT_EVENTS_PER_DAY: 1_000_000,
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
  mkdirSync(join(webRoot, 'docs', 'getting-started'), { recursive: true });
  writeFileSync(join(webRoot, 'docs', 'index.html'), '<!doctype html><title>Docs index</title>');
  writeFileSync(
    join(webRoot, 'docs', 'getting-started', 'index.html'),
    '<!doctype html><title>Getting started</title>',
  );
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

  it.each([
    '/events',
    '/events/01a24670-8c1e-7000-8000-000000000001',
    '/deliveries',
    '/sources/',
    '/endpoints',
    '/settings/access',
    '/no-such-page', // the app shows its own Page not found
  ])('serves the app for the address %s, so a refresh or a shared link works', async (url) => {
    const web = make(true);
    for (const accept of ['text/html,application/xhtml+xml', '*/*', undefined]) {
      const res = await web.inject({
        method: 'GET',
        url,
        headers: accept === undefined ? {} : { accept },
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.body).toContain('Webhook Lab');
      expect(res.headers['cache-control']).toBe('no-cache');
    }
  });

  it.each([
    ['/api/v1/nope', 'a path under /api'],
    ['/hooks/nothing', 'a path under /hooks'],
    ['/docs/nothing', 'a page of the docs that does not exist'],
    ['/assets/missing-abc.js', 'a missing asset'],
    ['/robots.txt', 'a missing file'],
    ['/events/data.json', 'a path that names a file'],
  ])('keeps a JSON 404 for %s (%s)', async (url) => {
    const res = await make(true).inject({ method: 'GET', url, headers: { accept: 'text/html' } });
    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toContain('application/json');
  });

  it('does not hand the app to a client that only wants JSON, nor to other methods', async () => {
    const web = make(true);
    const json = await web.inject({
      method: 'GET',
      url: '/events',
      headers: { accept: 'application/json' },
    });
    expect(json.statusCode).toBe(404);
    expect((await web.inject({ method: 'POST', url: '/events' })).statusCode).toBe(404);
  });

  it.each([
    ['/docs', 'Docs index'],
    ['/docs/', 'Docs index'],
    ['/docs/getting-started', 'Getting started'],
    ['/docs/getting-started/', 'Getting started'],
  ])('serves the docs page at %s, with or without the trailing slash', async (url, title) => {
    const res = await make(true).inject({ method: 'GET', url });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain(title);
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it('keeps a JSON 404 for a docs page that does not exist, and ignores odd names', async () => {
    const web = make(true);
    for (const url of ['/docs/missing', '/docs/..%2Fassets', '/docs/getting-started/extra'])
      expect((await web.inject({ method: 'GET', url })).statusCode).toBe(404);
  });

  it('serves nothing when no web root is configured', async () => {
    const web = make(false);
    expect((await web.inject({ method: 'GET', url: '/' })).statusCode).toBe(404);
    expect((await web.inject({ method: 'GET', url: '/events' })).statusCode).toBe(404);
  });
});

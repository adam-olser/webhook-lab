import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Queue } from '@webhook-lab/core';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { CSP } from './security-headers';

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
// The pool connects lazily: these routes never touch the database.
const pool = new pg.Pool({ connectionString: 'postgres://unused@127.0.0.1:1/unused' });

let app: ReturnType<typeof buildApp>;
beforeAll(() => {
  const webRoot = mkdtempSync(join(tmpdir(), 'web-'));
  mkdirSync(join(webRoot, 'assets'));
  writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>Webhook Lab</title>');
  writeFileSync(join(webRoot, 'assets', 'app-abc123.js'), 'console.log(1)');
  app = buildApp({
    pool,
    queue,
    encryptionKey: Buffer.alloc(32, 1),
    apiKeyPepper: 'p'.repeat(32),
    config,
    webRoot,
  });
});
afterAll(async () => {
  await app.close();
});

const directives = Object.fromEntries(
  CSP.split(';')
    .map((d) => d.trim().split(/\s+/))
    .map(([name, ...values]) => [name ?? '', values]),
);

describe('security headers', () => {
  it.each([
    ['the page', '/'],
    ['a hashed asset', '/assets/app-abc123.js'],
    ['a JSON route', '/api/v1/health/live'],
    ['an API 404', '/api/v1/does-not-exist'],
    ['the public sign-in configuration', '/api/v1/auth/config'],
  ])('are on %s', async (_name, url) => {
    const res = await app.inject({ url });
    expect(res.headers['content-security-policy']).toBe(CSP);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('same-origin');
    expect(res.headers['permissions-policy']).toContain('camera=()');
  });

  it('do not disturb the caching the static files already carry', async () => {
    expect((await app.inject({ url: '/' })).headers['cache-control']).toBe('no-cache');
    expect((await app.inject({ url: '/assets/app-abc123.js' })).headers['cache-control']).toContain(
      'immutable',
    );
  });
});

describe('the policy itself', () => {
  it('lets only this site run scripts, load fonts and make requests', () => {
    expect(directives['default-src']).toEqual(["'self'"]);
    expect(directives['connect-src']).toEqual(["'self'"]);
    expect(directives['font-src']).toEqual(["'self'"]);
    expect(directives['script-src']).toBeUndefined(); // falls back to default-src 'self'
  });

  it('forbids framing, a changed base url and forms that post elsewhere', () => {
    expect(directives['frame-ancestors']).toEqual(["'none'"]);
    expect(directives['base-uri']).toEqual(["'none'"]);
    expect(directives['form-action']).toEqual(["'self'"]);
  });

  it('allows inline styles (React style attributes) and nothing inline for scripts', () => {
    expect(directives['style-src']).toContain("'unsafe-inline'");
    const weak = Object.entries(directives).filter(
      ([name, values]) =>
        name !== 'style-src' &&
        values.some((v) =>
          ["'unsafe-inline'", "'unsafe-eval'", '*', 'http:', 'https:'].includes(v),
        ),
    );
    expect(weak).toEqual([]);
  });
});

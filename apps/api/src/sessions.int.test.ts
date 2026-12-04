import { generateApiKey, generateSessionToken } from '@webhook-lab/core';
import { describe, expect, it } from 'vitest';
import { DAY, NOW, PEPPER, PUBLIC, csrf, useAuthHarness } from './testing/auth-harness';

const h = useAuthHarness();

describe('cookie sessions', () => {
  it('authenticate an existing management route', async () => {
    const s = await h.session();
    const res = await h.app().inject({ url: '/api/v1/sources', headers: { cookie: s.cookie } });
    expect(res.statusCode).toBe(200);
  });

  it('are refused, with one identical answer, when unknown, expired, idle or revoked', async () => {
    const unknown = `__Host-session=${generateSessionToken().token}`;
    const expired = await h.session(h.userId(), NOW - 1000);
    const idle = await h.session();
    await h
      .pool()
      .query('UPDATE sessions SET last_seen_at = $2 WHERE id = $1', [
        idle.id,
        new Date(NOW - 8 * DAY),
      ]);
    const revoked = await h.session();
    await h.pool().query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [revoked.id]);
    const bodies = new Set<string>();
    for (const cookie of [unknown, expired.cookie, idle.cookie, revoked.cookie]) {
      const res = await h.app().inject({ url: '/api/v1/sources', headers: { cookie } });
      expect(res.statusCode).toBe(401);
      bodies.add(res.body.replace(/"requestId":"[^"]+"/, ''));
    }
    expect(bodies.size).toBe(1);
  });

  it('do nothing without a public url, so the feature ships dark', async () => {
    const s = await h.session();
    const res = await h.bare().inject({ url: '/api/v1/sources', headers: { cookie: s.cookie } });
    expect(res.statusCode).toBe(401);
  });

  it('need no CSRF headers on a GET', async () => {
    const s = await h.session();
    const paths = [
      '/sources',
      '/endpoints',
      '/events',
      '/deliveries',
      '/stats',
      '/api-keys',
      '/sessions',
    ];
    const statuses = await Promise.all(
      paths.map(async (path) => {
        const res = await h.app().inject({ url: `/api/v1${path}`, headers: { cookie: s.cookie } });
        return [path, res.statusCode];
      }),
    );
    expect(statuses).toEqual(paths.map((p) => [p, 200]));
  });

  it('write last_seen at most once a minute', async () => {
    const s = await h.session();
    await h.app().inject({ url: '/api/v1/sources', headers: { cookie: s.cookie } });
    expect(await h.lastSeen(s.id)).toBe(NOW); // inside the minute: untouched
    const later = h.make({ publicUrl: PUBLIC, clock: () => NOW + 120_000 });
    await later.inject({ url: '/api/v1/sources', headers: { cookie: s.cookie } });
    expect(await h.lastSeen(s.id)).toBe(NOW + 120_000);
    await later.close();
  });
});

describe('Bearer keys and cookies together', () => {
  it('keep working exactly as before', async () => {
    const res = await h
      .app()
      .inject({ url: '/api/v1/sources', headers: { authorization: h.bearer() } });
    expect(res.statusCode).toBe(200);
  });

  it('let the Bearer key win over a stale cookie', async () => {
    const res = await h.app().inject({
      url: '/api/v1/sources',
      headers: {
        authorization: h.bearer(),
        cookie: `__Host-session=${generateSessionToken().token}`,
      },
    });
    expect(res.statusCode).toBe(200);
  });

  it('refuse a bad Bearer key even when the cookie is valid', async () => {
    const s = await h.session();
    const res = await h.app().inject({
      url: '/api/v1/sources',
      headers: { authorization: `Bearer ${generateApiKey(PEPPER).key}`, cookie: s.cookie },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe('CSRF protection for cookie requests', () => {
  const create = (headers: Record<string, string>) =>
    h.app().inject({
      method: 'POST',
      url: '/api/v1/sources',
      headers: { 'content-type': 'application/json', ...headers },
      payload: { name: 'x' },
    });

  it('refuses a change with no Origin, a foreign Origin, or no custom header, and changes nothing', async () => {
    const s = await h.session();
    for (const headers of [
      { cookie: s.cookie, 'x-requested-with': 'webhook-lab' },
      { cookie: s.cookie, origin: 'https://evil.example', 'x-requested-with': 'webhook-lab' },
      { cookie: s.cookie, origin: PUBLIC },
      { cookie: s.cookie, origin: 'null', 'x-requested-with': 'webhook-lab' },
    ]) {
      const res = await create(headers);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
    }
    expect(await h.sourcesCount()).toBe(0);
  });

  it('allows the same change from the dashboard', async () => {
    const s = await h.session();
    expect((await create({ cookie: s.cookie, ...csrf })).statusCode).toBe(201);
    expect(await h.sourcesCount()).toBe(1);
  });

  it('does not ask a Bearer key for any of it', async () => {
    expect((await create({ authorization: h.bearer() })).statusCode).toBe(201);
  });
});

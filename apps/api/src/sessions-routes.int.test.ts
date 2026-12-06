import { hashSessionToken } from '@webhook-lab/core';
import { linkIdentity } from '@webhook-lab/db';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PUBLIC, csrf, useAuthHarness } from './testing/auth-harness';

const h = useAuthHarness();
const logout = (headers: Record<string, string>) =>
  h.app().inject({ method: 'POST', url: '/api/v1/auth/logout', headers });
const sources = (cookie: string) => h.app().inject({ url: '/api/v1/sources', headers: { cookie } });

describe('GET /auth/session and /auth/config', () => {
  it('says who is signed in and how', async () => {
    const s = await h.session();
    const me = { id: h.userId(), email: 'me@example.com', avatarUrl: null };
    const viaCookie = await h
      .app()
      .inject({ url: '/api/v1/auth/session', headers: { cookie: s.cookie } });
    expect(viaCookie.json()).toEqual({ user: me, via: 'session' });
    const viaKey = await h
      .app()
      .inject({ url: '/api/v1/auth/session', headers: { authorization: h.bearer() } });
    expect(viaKey.json()).toEqual({ user: me, via: 'key' });
    expect((await h.app().inject({ url: '/api/v1/auth/session' })).statusCode).toBe(401);
  });

  it('gives the GitHub picture of an account that signed in with GitHub, and nothing else about it', async () => {
    await linkIdentity(h.pool(), {
      userId: h.userId(),
      provider: 'github',
      subject: '583231',
      label: 'octocat',
    });
    const res = await h
      .app()
      .inject({ url: '/api/v1/auth/session', headers: { authorization: h.bearer() } });
    expect(res.json()).toMatchObject({
      user: { avatarUrl: 'https://avatars.githubusercontent.com/u/583231?s=64' },
    });
  });

  it('reports what the sign-in screen may offer, without credentials', async () => {
    const res = await h.app().inject({ url: '/api/v1/auth/config' });
    expect(res.json()).toEqual({ github: false, keyLogin: true });
    const configured = h.make({ publicUrl: PUBLIC, login: { github: true, keyLogin: false } });
    expect((await configured.inject({ url: '/api/v1/auth/config' })).json()).toEqual({
      github: true,
      keyLogin: false,
    });
    await configured.close();
  });
});

describe('POST /auth/logout', () => {
  it('revokes the session, clears the cookie, and is idempotent', async () => {
    const s = await h.session();
    const out = await logout({ cookie: s.cookie, ...csrf });
    expect(out.statusCode).toBe(204);
    const cleared = String(out.headers['set-cookie']);
    expect(cleared).toContain('__Host-session=;');
    expect(cleared).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);
    expect(cleared).toContain('Path=/');
    expect(cleared).toContain('Secure');
    expect((await sources(s.cookie)).statusCode).toBe(401);
    expect((await logout({ cookie: s.cookie, ...csrf })).statusCode).toBe(204);
    expect((await logout(csrf)).statusCode).toBe(204);
  });

  it('is itself protected against CSRF, so a stranger cannot sign you out', async () => {
    const s = await h.session();
    expect((await logout({ cookie: s.cookie })).statusCode).toBe(403);
    expect((await sources(s.cookie)).statusCode).toBe(200);
  });
});

describe('the sessions list', () => {
  it("shows only the caller's sessions and marks the current one", async () => {
    const mine = await h.session();
    const second = await h.session();
    await h.session(h.otherUserId());
    const res = await h.app().inject({ url: '/api/v1/sessions', headers: { cookie: mine.cookie } });
    const items = z
      .object({
        items: z.array(
          z.object({ id: z.string(), deviceLabel: z.string().nullable(), current: z.boolean() }),
        ),
      })
      .parse(res.json()).items;
    expect(items.map((i) => i.id).sort()).toEqual([mine.id, second.id].sort());
    expect(items.find((i) => i.id === mine.id)?.current).toBe(true);
    expect(items.find((i) => i.id === second.id)?.current).toBe(false);
    expect(items[0]?.deviceLabel).toBe('Safari on macOS');
    expect(res.body).not.toContain(mine.token);
    expect(res.body).not.toContain(hashSessionToken(mine.token));
  });

  it("revokes one of your own, and cannot touch anyone else's", async () => {
    const mine = await h.session();
    const second = await h.session();
    const theirs = await h.session(h.otherUserId());
    const call = (id: string) =>
      h.app().inject({
        method: 'DELETE',
        url: `/api/v1/sessions/${id}`,
        headers: { cookie: mine.cookie, ...csrf },
      });
    expect((await call(theirs.id)).statusCode).toBe(404);
    expect((await call(second.id)).statusCode).toBe(204);
    expect((await sources(second.cookie)).statusCode).toBe(401);
    expect((await sources(theirs.cookie)).statusCode).toBe(200);
  });
});

describe('logs', () => {
  it('never contain a session token, a cookie or a set-cookie header', async () => {
    const s = await h.session();
    await sources(s.cookie);
    await logout({ cookie: s.cookie, ...csrf });
    const all = h.logs();
    expect(all.length).toBeGreaterThan(0);
    expect(all).not.toContain(s.token);
    expect(all).not.toContain('__Host-session');
  });
});

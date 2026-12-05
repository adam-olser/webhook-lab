import { Secret, generateOauthState, parseOauthCookie, pkceChallenge } from '@webhook-lab/core';
import { linkIdentity } from '@webhook-lab/db';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { ExchangeResult, GithubPort, UserResult } from './github';
import { createApiMetrics } from './metrics';
import { PUBLIC, useAuthHarness } from './testing/auth-harness';

const h = useAuthHarness();
const SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';

/** GitHub as a test double. A code works once, as the real one does. */
class FakeGithub implements GithubPort {
  readonly accounts = new Map<string, { id: string; login: string }>();
  readonly used = new Set<string>();
  verifiers: string[] = [];
  failUser = false;
  grant(code: string, id: string): void {
    this.accounts.set(code, { id, login: 'octocat' });
  }
  exchangeCode(v: {
    code: string;
    verifier: string;
    redirectUri: string;
  }): Promise<ExchangeResult> {
    this.verifiers.push(v.verifier);
    if (this.used.has(v.code) || !this.accounts.has(v.code)) return Promise.resolve({ ok: false });
    this.used.add(v.code);
    return Promise.resolve({ ok: true, accessToken: new Secret(`gho_${v.code}`) });
  }
  fetchUser(token: Secret): Promise<UserResult> {
    const account = this.accounts.get(token.reveal().replace('gho_', ''));
    if (this.failUser || !account) return Promise.resolve({ ok: false });
    return Promise.resolve({ ok: true, ...account });
  }
}

const GITHUB_ID = '583231';
let fake = new FakeGithub();
const metrics = createApiMetrics();
const login = () =>
  h.make({
    publicUrl: PUBLIC,
    github: { port: fake, clientId: 'Iv1.abc' },
    login: { github: true, keyLogin: true },
    clock: () => Date.parse('2026-06-01T12:00:00Z'),
    metrics,
  });

/** Start a login and return what the browser would hold: the cookie, state and verifier. */
async function begin(app = login()) {
  const res = await app.inject({ url: '/api/v1/auth/github/login' });
  const set = String(res.headers['set-cookie']);
  const cookie = /__Host-oauth=([^;]+)/.exec(set)?.[1] ?? '';
  const parsed = parseOauthCookie(cookie);
  return { app, res, set, cookie, state: parsed?.state ?? '', verifier: parsed?.verifier ?? '' };
}
const finish = (app: ReturnType<typeof login>, q: string, cookie?: string) =>
  app.inject({
    url: `/api/v1/auth/github/callback?${q}`,
    headers: {
      'user-agent': SAFARI,
      ...(cookie === undefined ? {} : { cookie: `__Host-oauth=${cookie}` }),
    },
  });
const counts = async () => {
  const r = await h.pool().query(`SELECT
    (SELECT count(*) FROM users) AS users,
    (SELECT count(*) FROM user_identities) AS identities,
    (SELECT count(*) FROM sessions) AS sessions`);
  return z
    .object({
      users: z.coerce.number(),
      identities: z.coerce.number(),
      sessions: z.coerce.number(),
    })
    .parse(r.rows[0]);
};
const link = (userId: string, id = GITHUB_ID) =>
  linkIdentity(h.pool(), { userId, provider: 'github', subject: id, label: 'octocat' });
const reset = () => {
  fake = new FakeGithub();
};

describe('GET /auth/github/login', () => {
  it('sends the browser to GitHub with state, a PKCE S256 challenge and no scope', async () => {
    reset();
    const { res, set, state, verifier } = await begin();
    expect(res.statusCode).toBe(302);
    const to = new URL(String(res.headers.location));
    expect(`${to.origin}${to.pathname}`).toBe('https://github.com/login/oauth/authorize');
    expect(to.searchParams.get('client_id')).toBe('Iv1.abc');
    expect(to.searchParams.get('redirect_uri')).toBe(`${PUBLIC}/api/v1/auth/github/callback`);
    expect(to.searchParams.get('state')).toBe(state);
    expect(to.searchParams.get('code_challenge')).toBe(pkceChallenge(verifier));
    expect(to.searchParams.get('code_challenge_method')).toBe('S256');
    expect(to.searchParams.has('scope')).toBe(false);
    for (const attr of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=600'])
      expect(set).toContain(attr);
    expect(set).not.toContain('Domain');
    expect(res.body).toBe('');
  });

  it('is not there at all when GitHub login is not configured', async () => {
    const res = await h.app().inject({ url: '/api/v1/auth/github/login' });
    expect(res.statusCode).toBe(404);
  });
});

describe('GET /auth/github/callback, success', () => {
  it('signs a linked account in with a session cookie and a device label', async () => {
    reset();
    await link(h.userId());
    fake.grant('code1', GITHUB_ID);
    const { app, state, verifier, cookie } = await begin();
    const res = await finish(app, `code=code1&state=${state}`, cookie);
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/events');
    expect(res.body).toBe('');
    expect(fake.verifiers).toEqual([verifier]); // PKCE: the verifier travelled to GitHub

    const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    const session = cookies.find((c) => c.startsWith('__Host-session='));
    for (const attr of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=2592000'])
      expect(session).toContain(attr);
    expect(session).not.toContain('Domain');
    expect(cookies.find((c) => c.startsWith('__Host-oauth='))).toMatch(
      /Max-Age=0|Expires=Thu, 01 Jan 1970/,
    );

    const row = z
      .object({ user_id: z.string(), device_label: z.string().nullable(), token_hash: z.string() })
      .parse(
        (await h.pool().query('SELECT user_id, device_label, token_hash FROM sessions')).rows[0],
      );
    expect(row).toMatchObject({ user_id: h.userId(), device_label: 'Safari on macOS' });
    const token = /__Host-session=([^;]+)/.exec(String(session))?.[1] ?? '';
    expect(JSON.stringify(row)).not.toContain(token);

    const me = await app.inject({
      url: '/api/v1/auth/session',
      headers: { cookie: `__Host-session=${token}` },
    });
    expect(me.json()).toMatchObject({ user: { email: 'me@example.com' }, via: 'session' });
  });

  it('opens the data of the user the identity is linked to, and no one elses', async () => {
    reset();
    await link(h.otherUserId(), '999');
    fake.grant('codeB', '999');
    await h
      .pool()
      .query(`INSERT INTO sources (user_id, name, ingest_key) VALUES ($1,'mine','k1')`, [
        h.userId(),
      ]);
    const { app, state, cookie } = await begin();
    const res = await finish(app, `code=codeB&state=${state}`, cookie);
    const token = /__Host-session=([^;]+)/.exec(String(res.headers['set-cookie']))?.[1] ?? '';
    const list = await app.inject({
      url: '/api/v1/sources',
      headers: { cookie: `__Host-session=${token}` },
    });
    expect(list.json()).toMatchObject({ items: [] });
    const me = await app.inject({
      url: '/api/v1/auth/session',
      headers: { cookie: `__Host-session=${token}` },
    });
    expect(me.json()).toMatchObject({ user: { email: 'other@example.com' } });
  });
});

describe('GET /auth/github/callback, every failure', () => {
  const denied = '/events?login=denied';
  const failed = '/events?login=failed';
  interface Case {
    name: string;
    run: () => Promise<{
      res: { statusCode: number; headers: Record<string, unknown>; body: string };
      expected: string;
    }>;
  }

  const cases: Case[] = [
    {
      name: 'no state cookie',
      run: async () => {
        const { app, state } = await begin();
        return { res: await finish(app, `code=c&state=${state}`), expected: denied };
      },
    },
    {
      name: 'a state that does not match the cookie',
      run: async () => {
        const { app, cookie } = await begin();
        return {
          res: await finish(app, `code=c&state=${generateOauthState()}`, cookie),
          expected: denied,
        };
      },
    },
    {
      name: 'a garbage cookie',
      run: async () => {
        const { app, state } = await begin();
        return {
          res: await finish(app, `code=c&state=${state}`, 'not-a-cookie'),
          expected: denied,
        };
      },
    },
    {
      name: 'no code',
      run: async () => {
        const { app, state, cookie } = await begin();
        return { res: await finish(app, `state=${state}`, cookie), expected: denied };
      },
    },
    {
      name: 'a code GitHub does not accept',
      run: async () => {
        const { app, state, cookie } = await begin();
        return { res: await finish(app, `code=unknown&state=${state}`, cookie), expected: failed };
      },
    },
    {
      name: 'GitHub failing to say who you are',
      run: async () => {
        fake.grant('c', GITHUB_ID);
        fake.failUser = true;
        const { app, state, cookie } = await begin();
        return { res: await finish(app, `code=c&state=${state}`, cookie), expected: failed };
      },
    },
    {
      name: 'a GitHub account nobody linked',
      run: async () => {
        fake.grant('c', '424242');
        const { app, state, cookie } = await begin();
        return { res: await finish(app, `code=c&state=${state}`, cookie), expected: denied };
      },
    },
  ];

  it.each(cases)('creates nothing and says nothing for $name', async ({ run }) => {
    reset();
    await link(h.userId());
    const before = await counts();
    const { res, expected } = await run();
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(expected);
    expect(res.body).toBe('');
    expect(String(res.headers['set-cookie'])).not.toContain('__Host-session=');
    expect(await counts()).toEqual(before);
  });

  it('refuses the same callback a second time', async () => {
    reset();
    await link(h.userId());
    fake.grant('once', GITHUB_ID);
    const { app, state, cookie } = await begin();
    expect((await finish(app, `code=once&state=${state}`, cookie)).headers.location).toBe(
      '/events',
    );
    const again = await finish(app, `code=once&state=${state}`, cookie);
    expect(again.headers.location).toBe(failed);
    expect((await counts()).sessions).toBe(1);
  });
});

describe('observability', () => {
  it('counts every outcome, and never logs a code, a state, a token or who signed in', async () => {
    reset();
    await link(h.userId());
    fake.grant('good', GITHUB_ID);
    const one = await begin();
    await finish(one.app, `code=good&state=${one.state}`, one.cookie);
    fake.grant('other', '424242');
    const two = await begin();
    await finish(two.app, `code=other&state=${two.state}`, two.cookie);
    const text = await metrics.registry.metrics();
    expect(text).toMatch(/webhooklab_auth_logins_total\{result="ok"\} [1-9]/);
    expect(text).toMatch(/webhooklab_auth_logins_total\{result="not_allowed"\} [1-9]/);
    const all = h.logs();
    const leaked = ['gho_', one.state, one.verifier, 'octocat', GITHUB_ID, '__Host-oauth'].filter(
      (secret) => all.includes(secret),
    );
    expect(leaked).toEqual([]);
  });
});

import { parseOauthCookie } from '@webhook-lab/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { SignupPolicy } from './routes/github-auth';
import { FakeGithub } from './testing/fake-github';
import { NOW, PUBLIC, useAuthHarness } from './testing/auth-harness';

const h = useAuthHarness();
const DAY = 86_400_000;
const OPEN = { open: true, minAgeDays: 30, maxAccounts: 100, perAddressPerHour: 5 } as const;

const make = (fake: FakeGithub, signup?: SignupPolicy) =>
  h.make({
    publicUrl: PUBLIC,
    github: { port: fake, clientId: 'Iv1.abc' },
    login: { github: true, keyLogin: true },
    clock: () => NOW,
    ...(signup === undefined ? {} : { signup }),
  });

/** One complete GitHub sign-in as a browser would do it. */
async function signIn(app: ReturnType<typeof make>, fake: FakeGithub, id: string, age = 400) {
  const code = `c${id}${String(Math.random())}`;
  fake.grant(code, id, NOW - age * DAY);
  const start = await app.inject({ url: '/api/v1/auth/github/login' });
  const cookie = /__Host-oauth=([^;]+)/.exec(String(start.headers['set-cookie']))?.[1] ?? '';
  const state = parseOauthCookie(cookie)?.state ?? '';
  const res = await app.inject({
    url: `/api/v1/auth/github/callback?code=${code}&state=${state}`,
    headers: { cookie: `__Host-oauth=${cookie}` },
  });
  return { res, location: String(res.headers.location) };
}
const count = async (table: string) =>
  z
    .object({ n: z.coerce.number() })
    .parse((await h.pool().query(`SELECT count(*) AS n FROM ${table}`)).rows[0]).n;

describe('signing up with GitHub', () => {
  it('is closed by default: an unknown account is refused and nothing is made', async () => {
    const fake = new FakeGithub();
    const { location } = await signIn(make(fake), fake, '900');
    expect(location).toBe('/events?login=denied');
    expect(await count('users')).toBe(2); // the harness's two
  });

  it('makes a limited account for an unknown one when it is open, and signs it in', async () => {
    const fake = new FakeGithub();
    const { res, location } = await signIn(make(fake, OPEN), fake, '900');
    expect(location).toBe('/events');
    expect(String(res.headers['set-cookie'])).toContain('__Host-session=');
    const row = z
      .object({ email: z.string(), unlimited: z.boolean() })
      .parse(
        (await h.pool().query(`SELECT email, unlimited FROM users WHERE email LIKE '900+%'`))
          .rows[0],
      );
    expect(row).toEqual({ email: '900+octocat@users.noreply.github.com', unlimited: false });
    expect(await count('sessions')).toBe(1);
  });

  it('lets the same person back in to the same account', async () => {
    const fake = new FakeGithub();
    const app = make(fake, OPEN);
    await signIn(app, fake, '900');
    const again = await signIn(app, fake, '900');
    expect(again.location).toBe('/events');
    expect(await count('users')).toBe(3);
    expect(await count('user_identities')).toBe(1);
  });

  it('refuses a GitHub account younger than the minimum, and accepts one exactly at it', async () => {
    const fake = new FakeGithub();
    const app = make(fake, OPEN);
    expect((await signIn(app, fake, '901', 29)).location).toBe('/events?login=new');
    expect(await count('users')).toBe(2);
    expect((await signIn(app, fake, '902', 30)).location).toBe('/events');
    expect(await count('users')).toBe(3);
  });

  it('refuses a new account when the service is full, but not one that already has an account', async () => {
    const fake = new FakeGithub();
    const app = make(fake, { ...OPEN, maxAccounts: 3 });
    expect((await signIn(app, fake, '903')).location).toBe('/events'); // 2 + 1 = the cap
    expect((await signIn(app, fake, '904')).location).toBe('/events?login=full');
    expect((await signIn(app, fake, '903')).location).toBe('/events');
  });

  it('limits how many accounts one address can make in an hour', async () => {
    const fake = new FakeGithub();
    const app = make(fake, { ...OPEN, perAddressPerHour: 2 });
    expect((await signIn(app, fake, '905')).location).toBe('/events');
    expect((await signIn(app, fake, '906')).location).toBe('/events');
    expect((await signIn(app, fake, '907')).location).toBe('/events?login=busy');
    expect((await signIn(app, fake, '905')).location).toBe('/events'); // signing in again is free
    expect(await count('users')).toBe(4);
  });

  it('makes one account when the same person finishes twice at once', async () => {
    const fake = new FakeGithub();
    const app = make(fake, OPEN);
    await Promise.all([signIn(app, fake, '908'), signIn(app, fake, '908')]);
    expect(await count('users')).toBe(3);
  });
});

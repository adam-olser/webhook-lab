import { hashApiKeySecret, parseApiKey } from '@webhook-lab/core';
import { findApiKey, findIdentity } from '@webhook-lab/db';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import { z } from 'zod';
import { createTestDatabase } from '../../../../packages/db/src/testing/postgres';
import { issueKey, linkGithub } from './operator';

const PEPPER = 'p'.repeat(32);
let db: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: pg.Pool;
let userId: string;
let otherId: string;

beforeAll(async () => {
  db = await createTestDatabase(inject('pgAdminUrl'));
  pool = new pg.Pool({ connectionString: db.url });
  pool.on('error', () => undefined);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});
beforeEach(async () => {
  await pool.query('TRUNCATE users CASCADE');
  const insert = async (email: string) =>
    z
      .object({ id: z.string() })
      .parse(
        (await pool.query('INSERT INTO users (email) VALUES ($1) RETURNING id', [email])).rows[0],
      ).id;
  userId = await insert('me@example.com');
  otherId = await insert('other@example.com');
});

const count = async (table: string) =>
  z
    .object({ n: z.coerce.number() })
    .parse((await pool.query(`SELECT count(*) AS n FROM ${table}`)).rows[0]).n;

describe('issueKey', () => {
  it('adds a key to an existing user, found by email or by id, and creates no user', async () => {
    const byEmail = await issueKey(pool, PEPPER, { ref: 'me@example.com', newUser: false });
    const byId = await issueKey(pool, PEPPER, { ref: userId, newUser: false });
    expect(byEmail).toMatchObject({ ok: true, userId, created: false });
    expect(byId).toMatchObject({ ok: true, userId, created: false });
    expect(await count('users')).toBe(2);
    expect(await count('api_keys')).toBe(2);
  });

  it('issues a key that actually authenticates as that user, and stores only its hash', async () => {
    const r = await issueKey(pool, PEPPER, { ref: 'me@example.com', newUser: false });
    if (!r.ok) throw new Error('expected a key');
    const parsed = parseApiKey(r.key);
    const row = parsed ? await findApiKey(pool, parsed.prefix) : undefined;
    expect(row?.user_id).toBe(userId);
    expect(row?.key_hash).toBe(hashApiKeySecret(parsed?.secret ?? '', PEPPER));
    expect(JSON.stringify((await pool.query('SELECT * FROM api_keys')).rows)).not.toContain(
      parsed?.secret ?? 'x',
    );
  });

  it('refuses an unknown email without the flag, and creates nothing', async () => {
    const r = await issueKey(pool, PEPPER, { ref: 'typo@example.com', newUser: false });
    expect(r).toEqual({ ok: false, reason: 'no_such_user' });
    expect(await count('users')).toBe(2);
    expect(await count('api_keys')).toBe(0);
  });

  it('creates the user and the key for an unknown email when asked to', async () => {
    const r = await issueKey(pool, PEPPER, { ref: 'new@example.com', newUser: true });
    expect(r).toMatchObject({ ok: true, created: true });
    expect(await count('users')).toBe(3);
    expect(await count('api_keys')).toBe(1);
  });

  it.each([
    ['an id that does not exist', '00000000-0000-7000-8000-000000000000'],
    ['something that is not an email', 'not an email'],
    ['an empty reference', ''],
  ])('will not create a user from %s, even when asked to', async (_name, ref) => {
    const r = await issueKey(pool, PEPPER, { ref, newUser: true });
    expect(r).toEqual({ ok: false, reason: 'bad_email' });
    expect(await count('users')).toBe(2);
    expect(await count('api_keys')).toBe(0);
  });
});

describe('linkGithub', () => {
  const noLookup = vi.fn(() => Promise.resolve(undefined));

  it('links a numeric id to an existing user, by email or by id', async () => {
    expect(
      await linkGithub(pool, { ref: 'me@example.com', github: { id: '583231' }, lookup: noLookup }),
    ).toMatchObject({ ok: true, status: 'linked', userId });
    expect(await findIdentity(pool, 'github', '583231')).toEqual({ userId });
    expect(
      await linkGithub(pool, { ref: otherId, github: { id: '42' }, lookup: noLookup }),
    ).toMatchObject({
      ok: true,
      userId: otherId,
    });
  });

  it('refuses an unknown user, and creates neither a user nor a link', async () => {
    const r = await linkGithub(pool, {
      ref: 'nobody@example.com',
      github: { id: '1' },
      lookup: noLookup,
    });
    expect(r).toEqual({ ok: false, reason: 'no_such_user' });
    expect(await count('users')).toBe(2);
    expect(await count('user_identities')).toBe(0);
  });

  it.each(['abc', '-1', '0', '1.5', '', '12345678901234567890', ' 5', '5 '])(
    'refuses the github id %j',
    async (id) => {
      const r = await linkGithub(pool, { ref: 'me@example.com', github: { id }, lookup: noLookup });
      expect(r).toEqual({ ok: false, reason: 'bad_github_id' });
      expect(await count('user_identities')).toBe(0);
    },
  );

  it('looks a login up for its id and keeps the login as a label', async () => {
    const lookup = vi.fn(() => Promise.resolve({ id: '583231', login: 'octocat' }));
    const r = await linkGithub(pool, {
      ref: 'me@example.com',
      github: { login: 'octocat' },
      lookup,
    });
    expect(r).toMatchObject({ ok: true, status: 'linked', githubId: '583231' });
    expect(lookup).toHaveBeenCalledWith('octocat');
    const label = z
      .object({ label: z.string().nullable() })
      .parse((await pool.query('SELECT label FROM user_identities')).rows[0]).label;
    expect(label).toBe('octocat');
  });

  it('refuses a login GitHub does not know, and does not ask GitHub when given an id', async () => {
    const r = await linkGithub(pool, {
      ref: 'me@example.com',
      github: { login: 'ghost' },
      lookup: noLookup,
    });
    expect(r).toEqual({ ok: false, reason: 'login_not_found' });
    noLookup.mockClear();
    await linkGithub(pool, { ref: 'me@example.com', github: { id: '7' }, lookup: noLookup });
    expect(noLookup).not.toHaveBeenCalled();
  });

  it('says so when the account is already linked to this user, and adds nothing', async () => {
    await linkGithub(pool, { ref: 'me@example.com', github: { id: '9' }, lookup: noLookup });
    const again = await linkGithub(pool, {
      ref: 'me@example.com',
      github: { id: '9' },
      lookup: noLookup,
    });
    expect(again).toMatchObject({ ok: true, status: 'already_yours' });
    expect(await count('user_identities')).toBe(1);
  });

  it('refuses an account that belongs to another user, and leaves the first owner in place', async () => {
    await linkGithub(pool, { ref: 'other@example.com', github: { id: '9' }, lookup: noLookup });
    const r = await linkGithub(pool, {
      ref: 'me@example.com',
      github: { id: '9' },
      lookup: noLookup,
    });
    expect(r).toEqual({ ok: false, reason: 'linked_to_another_user' });
    expect(await findIdentity(pool, 'github', '9')).toEqual({ userId: otherId });
  });
});

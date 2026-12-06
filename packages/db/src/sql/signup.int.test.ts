import pg from 'pg';
import { z } from 'zod';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createTestDatabase } from '../testing/postgres';
import { withTx } from '../tx';
import { findIdentity } from './identities';
import { signUpIdentity } from './signup';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: pg.Pool;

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
});

const join = (subject: string, maxAccounts = 100) =>
  withTx(pool, (tx) =>
    signUpIdentity(tx, {
      provider: 'github',
      subject,
      label: 'octocat',
      email: `${subject}+octocat@users.noreply.github.com`,
      maxAccounts,
    }),
  );
const count = async (table: string) =>
  z
    .object({ n: z.coerce.number() })
    .parse((await pool.query(`SELECT count(*) AS n FROM ${table}`)).rows[0]).n;

describe('signUpIdentity', () => {
  it('creates a limited account with the identity linked to it', async () => {
    const r = await join('583231');
    expect(r.kind).toBe('created');
    const found = await findIdentity(pool, 'github', '583231');
    expect(found).toEqual({ userId: r.kind === 'created' ? r.userId : '' });
    const user = z
      .object({ email: z.string(), unlimited: z.boolean() })
      .parse((await pool.query('SELECT email, unlimited FROM users')).rows[0]);
    expect(user).toEqual({ email: '583231+octocat@users.noreply.github.com', unlimited: false });
  });

  it('answers with the same account the second time, and makes nothing new', async () => {
    const first = await join('1');
    const second = await join('1');
    expect(second.kind).toBe('existing');
    expect(second.kind === 'existing' && first.kind === 'created' && second.userId).toBe(
      first.kind === 'created' ? first.userId : '',
    );
    expect(await count('users')).toBe(1);
  });

  it('makes exactly one account when the same person arrives twice at once', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => join('7')));
    expect(results.filter((r) => r.kind === 'created')).toHaveLength(1);
    expect(await count('users')).toBe(1);
    expect(await count('user_identities')).toBe(1);
  });

  it('stops at the cap on accounts, exactly, even when many arrive at once', async () => {
    await pool.query(`INSERT INTO users (email) VALUES ('operator@example.com')`);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => join(String(100 + i), 4)),
    );
    expect(results.filter((r) => r.kind === 'created')).toHaveLength(3); // 1 operator + 3 = 4
    expect(results.filter((r) => r.kind === 'full')).toHaveLength(5);
    expect(await count('users')).toBe(4);
  });

  it('still lets an existing account in when the service is full', async () => {
    await join('1', 10);
    expect((await join('1', 1)).kind).toBe('existing');
  });
});

import pg from 'pg';
import { z } from 'zod';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { seedBase, type Seed } from '../testing/fixtures';
import { createTestDatabase } from '../testing/postgres';
import { findIdentity, findUserByRef, linkIdentity, unlinkIdentity } from './identities';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: pg.Pool;
let seed: Seed;
let otherUserId: string;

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
  seed = await seedBase(pool);
  const other = await pool.query(`INSERT INTO users (email) VALUES ('o@example.com') RETURNING id`);
  otherUserId = z.object({ id: z.string() }).parse(other.rows[0]).id;
});

const link = (userId: string, subject = '583231') =>
  linkIdentity(pool, { userId, provider: 'github', subject, label: 'octocat' });

describe('identities', () => {
  it('links an identity and resolves it to its user', async () => {
    expect(await link(seed.userId)).toBe('linked');
    expect(await findIdentity(pool, 'github', '583231')).toEqual({ userId: seed.userId });
  });

  it('finds nothing for an identity that was never linked', async () => {
    expect(await findIdentity(pool, 'github', '999')).toBeUndefined();
  });

  it('keeps the first owner when the same identity is linked again, to anyone', async () => {
    await link(seed.userId);
    expect(await link(seed.userId)).toBe('already_linked');
    expect(await link(otherUserId)).toBe('already_linked');
    expect(await findIdentity(pool, 'github', '583231')).toEqual({ userId: seed.userId });
  });

  it('allows one user several identities', async () => {
    await link(seed.userId, '1');
    await link(seed.userId, '2');
    expect(await findIdentity(pool, 'github', '2')).toEqual({ userId: seed.userId });
  });

  it('rejects a provider that is not allowed', async () => {
    await expect(
      pool.query(
        `INSERT INTO user_identities (user_id, provider, subject) VALUES ($1, 'myspace', '1')`,
        [seed.userId],
      ),
    ).rejects.toThrow(/user_identities_provider/);
  });

  it('will not link an identity to a user that does not exist', async () => {
    await expect(link('00000000-0000-7000-8000-000000000000')).rejects.toThrow();
  });

  it('unlinks once', async () => {
    await link(seed.userId);
    expect(await unlinkIdentity(pool, 'github', '583231')).toBe(true);
    expect(await unlinkIdentity(pool, 'github', '583231')).toBe(false);
    expect(await findIdentity(pool, 'github', '583231')).toBeUndefined();
  });
});

describe('findUserByRef', () => {
  it('finds a user by email or by id, and by nothing else', async () => {
    expect(await findUserByRef(pool, 't@example.com')).toEqual({
      id: seed.userId,
      email: 't@example.com',
    });
    expect(await findUserByRef(pool, seed.userId)).toEqual({
      id: seed.userId,
      email: 't@example.com',
    });
    expect(await findUserByRef(pool, 'nobody@example.com')).toBeUndefined();
    expect(await findUserByRef(pool, '00000000-0000-7000-8000-000000000000')).toBeUndefined();
    expect(await findUserByRef(pool, "x' OR '1'='1")).toBeUndefined();
  });
});

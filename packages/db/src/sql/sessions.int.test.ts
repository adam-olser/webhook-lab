import pg from 'pg';
import { z } from 'zod';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { seedBase, type Seed } from '../testing/fixtures';
import { createTestDatabase } from '../testing/postgres';
import {
  createSession,
  deleteStaleSessions,
  findSessionByTokenHash,
  listSessions,
  revokeAllSessions,
  revokeSession,
  revokeSessionByTokenHash,
  touchSession,
} from './sessions';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: pg.Pool;
let seed: Seed;
let otherUserId: string;

const DAY = 86_400_000;
const NOW = new Date('2026-06-01T12:00:00Z');
const at = (ms: number) => new Date(NOW.getTime() + ms);
const hash = (n: string) => n.padEnd(64, '0');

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

const seenAt = (id: string, when: Date) =>
  pool.query(`UPDATE sessions SET last_seen_at = $2 WHERE id = $1`, [id, when]);
const make = (tokenHash: string, userId = seed.userId, expiresAt = at(30 * DAY)) =>
  createSession(pool, { userId, tokenHash, deviceLabel: 'Safari on macOS', expiresAt });

describe('sessions', () => {
  it('creates a session and finds it by the hash of its token', async () => {
    const made = await make(hash('a'));
    const found = await findSessionByTokenHash(pool, hash('a'));
    expect(found).toMatchObject({
      id: made.id,
      userId: seed.userId,
      deviceLabel: 'Safari on macOS',
      revokedAt: null,
    });
    expect(found?.expiresAt.getTime()).toBe(at(30 * DAY).getTime());
  });

  it('finds nothing for an unknown hash, and never stores the token itself', async () => {
    await make(hash('a'));
    expect(await findSessionByTokenHash(pool, hash('b'))).toBeUndefined();
    const raw = await pool.query('SELECT * FROM sessions');
    expect(JSON.stringify(raw.rows)).not.toContain('"token"');
  });

  it('refuses a second session with the same token hash', async () => {
    await make(hash('a'));
    await expect(make(hash('a'))).rejects.toThrow();
  });

  it('touch only moves last_seen forward', async () => {
    const s = await make(hash('a'));
    await seenAt(s.id, NOW);
    expect(await touchSession(pool, s.id, at(2 * DAY))).toBe(true);
    expect(await touchSession(pool, s.id, at(1 * DAY))).toBe(false);
    const found = await findSessionByTokenHash(pool, hash('a'));
    expect(found?.lastSeenAt.getTime()).toBe(at(2 * DAY).getTime());
  });

  it('does not touch a revoked session', async () => {
    const s = await make(hash('a'));
    await seenAt(s.id, NOW);
    await revokeSessionByTokenHash(pool, hash('a'));
    expect(await touchSession(pool, s.id, at(DAY))).toBe(false);
  });

  it('revokes by id only for the owner, and only once', async () => {
    const s = await make(hash('a'));
    expect(await revokeSession(pool, otherUserId, s.id)).toBe(false);
    expect(await revokeSession(pool, seed.userId, s.id)).toBe(true);
    expect(await revokeSession(pool, seed.userId, s.id)).toBe(false);
    expect((await findSessionByTokenHash(pool, hash('a')))?.revokedAt).not.toBeNull();
  });

  it('revokes by token hash, once', async () => {
    await make(hash('a'));
    expect(await revokeSessionByTokenHash(pool, hash('a'))).toBe(true);
    expect(await revokeSessionByTokenHash(pool, hash('a'))).toBe(false);
    expect(await revokeSessionByTokenHash(pool, hash('zz'))).toBe(false);
  });

  it('revokes every session of a user and nobody elses', async () => {
    await make(hash('a'));
    await make(hash('b'));
    await make(hash('c'), otherUserId);
    expect(await revokeAllSessions(pool, seed.userId)).toBe(2);
    expect((await findSessionByTokenHash(pool, hash('c')))?.revokedAt).toBeNull();
  });

  it('lists the active sessions of one user, newest first', async () => {
    const first = await make(hash('a'));
    const second = await make(hash('b'));
    await make(hash('c'), otherUserId);
    await make(hash('d'), seed.userId, at(-DAY));
    const gone = await make(hash('e'));
    await revokeSession(pool, seed.userId, gone.id);
    const list = await listSessions(pool, seed.userId, NOW);
    expect(list.map((s) => s.id)).toEqual([second.id, first.id]);
  });
});

describe('deleteStaleSessions', () => {
  it('removes expired, idle and long-revoked sessions and keeps the rest', async () => {
    const live = await make(hash('live'));
    await make(hash('exp'), seed.userId, at(-DAY));
    const idle = await make(hash('idle'));
    await pool.query(`UPDATE sessions SET last_seen_at = $2 WHERE id = $1`, [
      idle.id,
      at(-8 * DAY),
    ]);
    const oldRevoked = await make(hash('oldrev'));
    await revokeSession(pool, seed.userId, oldRevoked.id);
    await pool.query(`UPDATE sessions SET revoked_at = $2 WHERE id = $1`, [
      oldRevoked.id,
      at(-2 * DAY),
    ]);
    const freshRevoked = await make(hash('freshrev'));
    await revokeSession(pool, seed.userId, freshRevoked.id);
    await pool.query(`UPDATE sessions SET revoked_at = $2 WHERE id = $1`, [
      freshRevoked.id,
      at(-3_600_000),
    ]);

    const removed = await deleteStaleSessions(pool, { now: NOW, idleBefore: at(-7 * DAY) });
    expect(removed).toBe(3);
    const left = await pool.query('SELECT id FROM sessions ORDER BY id');
    expect(
      z
        .array(z.object({ id: z.string() }))
        .parse(left.rows)
        .map((r) => r.id)
        .sort(),
    ).toEqual([live.id, freshRevoked.id].sort());
  });
});

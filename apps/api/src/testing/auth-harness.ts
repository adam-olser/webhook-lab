import { generateApiKey, generateSessionToken, type Queue } from '@webhook-lab/core';
import { createSession, createUserWithApiKey } from '@webhook-lab/db';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, inject } from 'vitest';
import { z } from 'zod';
import { createTestDatabase } from '../../../../packages/db/src/testing/postgres';
import { buildApp } from '../app';

export const PEPPER = 'p'.repeat(32);
export const PUBLIC = 'https://lab.example.org';
export const NOW = Date.parse('2026-06-01T12:00:00Z');
export const DAY = 86_400_000;
/** What the dashboard sends on every change; a cookie request without it is refused. */
export const csrf = { origin: PUBLIC, 'x-requested-with': 'webhook-lab' };

const queue: Queue = { enqueue: () => Promise.resolve() };
export const testConfig = {
  LIMIT_SOURCES: 1000,
  LIMIT_ENDPOINTS: 1000,
  LIMIT_API_KEYS: 1000,
  LIMIT_EVENTS_PER_DAY: 1_000_000,
  LOG_LEVEL: 'info' as const,
  INGRESS_BODY_LIMIT_BYTES: 1_000_000,
  DELIVERY_MAX_ATTEMPTS: 8,
  ALLOW_PRIVATE_DESTINATIONS: false,
};
const must = <T>(v: T | undefined): T => {
  if (v === undefined) throw new Error('harness used before its hooks ran');
  return v;
};

/** A real database and two users (each with a Bearer key), plus helpers to mint cookie sessions. */
export function useAuthHarness() {
  let db: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
  let pool: pg.Pool | undefined;
  let app: ReturnType<typeof buildApp> | undefined;
  let bare: ReturnType<typeof buildApp> | undefined;
  let logs: string[] = [];
  let user: { id: string; bearer: string } | undefined;
  let other: string | undefined;

  const make = (extra: Record<string, unknown> = {}) =>
    buildApp({
      pool: must(pool),
      queue,
      encryptionKey: Buffer.alloc(32, 1),
      apiKeyPepper: PEPPER,
      config: testConfig,
      logStream: { write: (l: string) => logs.push(l) },
      ...extra,
    });
  const newUser = async (email: string) => {
    const k = generateApiKey(PEPPER);
    const id = await createUserWithApiKey(must(pool), {
      email,
      keyName: 't',
      prefix: k.prefix,
      keyHash: k.hash,
    });
    return { id, bearer: `Bearer ${k.key}` };
  };

  beforeAll(async () => {
    db = await createTestDatabase(inject('pgAdminUrl'));
    pool = new pg.Pool({ connectionString: db.url });
    pool.on('error', () => undefined);
    app = make({ publicUrl: PUBLIC, clock: () => NOW });
    bare = make({ clock: () => NOW }); // no public url: cookie sessions are off
  });
  afterAll(async () => {
    await app?.close();
    await bare?.close();
    await pool?.end();
    await db?.drop();
  });
  beforeEach(async () => {
    logs = [];
    await must(pool).query('TRUNCATE users CASCADE');
    user = await newUser('me@example.com');
    other = (await newUser('other@example.com')).id;
  });

  return {
    app: () => must(app),
    bare: () => must(bare),
    pool: () => must(pool),
    make,
    logs: () => logs.join('\n'),
    userId: () => must(user).id,
    bearer: () => must(user).bearer,
    otherUserId: () => must(other),
    /** A live session for a user (default: me); returns the cookie header that carries it. */
    async session(uid = must(user).id, expiresAt = NOW + 30 * DAY) {
      const { token, hash } = generateSessionToken();
      const row = await createSession(must(pool), {
        userId: uid,
        tokenHash: hash,
        deviceLabel: 'Safari on macOS',
        expiresAt: new Date(expiresAt),
      });
      await must(pool).query('UPDATE sessions SET last_seen_at = $2 WHERE id = $1', [
        row.id,
        new Date(NOW),
      ]);
      return { id: row.id, token, cookie: `__Host-session=${token}` };
    },
    async sourcesCount() {
      const rows = (await must(pool).query('SELECT count(*) AS n FROM sources')).rows;
      return z.object({ n: z.coerce.number() }).parse(rows[0]).n;
    },
    async lastSeen(id: string) {
      const rows = (
        await must(pool).query('SELECT last_seen_at AS t FROM sessions WHERE id = $1', [id])
      ).rows;
      return z.object({ t: z.date() }).parse(rows[0]).t.getTime();
    },
  };
}

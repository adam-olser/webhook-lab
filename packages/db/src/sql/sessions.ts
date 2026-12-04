import { z } from 'zod';
import { select, type Queryable } from './query';

export const sessionSchema = z.object({
  id: z.string(),
  userId: z.string(),
  deviceLabel: z.string().nullable(),
  createdAt: z.date(),
  lastSeenAt: z.date(),
  expiresAt: z.date(),
  revokedAt: z.date().nullable(),
});
export type SessionRow = z.infer<typeof sessionSchema>;

const COLS = `id, user_id AS "userId", device_label AS "deviceLabel", created_at AS "createdAt",
  last_seen_at AS "lastSeenAt", expires_at AS "expiresAt", revoked_at AS "revokedAt"`;
const idRow = z.object({ id: z.string() });

/** The token itself never reaches the database: callers pass its hash. */
export async function createSession(
  db: Queryable,
  v: { userId: string; tokenHash: string; deviceLabel: string | null; expiresAt: Date },
): Promise<SessionRow> {
  const [row] = await select(
    db,
    sessionSchema,
    `INSERT INTO sessions (user_id, token_hash, device_label, expires_at)
     VALUES ($1,$2,$3,$4) RETURNING ${COLS}`,
    [v.userId, v.tokenHash, v.deviceLabel, v.expiresAt],
  );
  if (!row) throw new Error('insert returned no row');
  return row;
}

/** Returns the row whatever its state; whether it is still usable is decided in core. */
export async function findSessionByTokenHash(
  db: Queryable,
  tokenHash: string,
): Promise<SessionRow | undefined> {
  const [row] = await select(
    db,
    sessionSchema,
    `SELECT ${COLS} FROM sessions WHERE token_hash = $1`,
    [tokenHash],
  );
  return row;
}

/** Moves last_seen forward, never back, and never on a revoked session. */
export async function touchSession(db: Queryable, id: string, at: Date): Promise<boolean> {
  const rows = await select(
    db,
    idRow,
    `UPDATE sessions SET last_seen_at = $2
      WHERE id = $1 AND last_seen_at < $2 AND revoked_at IS NULL RETURNING id`,
    [id, at],
  );
  return rows.length > 0;
}

export async function revokeSession(db: Queryable, userId: string, id: string): Promise<boolean> {
  const rows = await select(
    db,
    idRow,
    `UPDATE sessions SET revoked_at = now()
      WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING id`,
    [id, userId],
  );
  return rows.length > 0;
}

export async function revokeSessionByTokenHash(db: Queryable, tokenHash: string): Promise<boolean> {
  const rows = await select(
    db,
    idRow,
    `UPDATE sessions SET revoked_at = now()
      WHERE token_hash = $1 AND revoked_at IS NULL RETURNING id`,
    [tokenHash],
  );
  return rows.length > 0;
}

/** "Sign out everywhere". Returns how many sessions were revoked. */
export async function revokeAllSessions(db: Queryable, userId: string): Promise<number> {
  const rows = await select(
    db,
    idRow,
    `UPDATE sessions SET revoked_at = now()
      WHERE user_id = $1 AND revoked_at IS NULL RETURNING id`,
    [userId],
  );
  return rows.length;
}

/** Sessions that are neither revoked nor past their absolute expiry, newest first. */
export const listSessions = (db: Queryable, userId: string, now: Date) =>
  select(
    db,
    sessionSchema,
    `SELECT ${COLS} FROM sessions
      WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > $2
      ORDER BY created_at DESC, id DESC`,
    [userId, now],
  );

/** Retention: expired, idle, and revoked for more than a day. */
export async function deleteStaleSessions(
  db: Queryable,
  v: { now: Date; idleBefore: Date },
): Promise<number> {
  const rows = await select(
    db,
    idRow,
    `DELETE FROM sessions
      WHERE expires_at < $1 OR last_seen_at < $2
         OR (revoked_at IS NOT NULL AND revoked_at < $1::timestamptz - interval '1 day')
      RETURNING id`,
    [v.now, v.idleBefore],
  );
  return rows.length;
}

import { z } from 'zod';
import { select, type Queryable } from './query';

const userRow = z.object({ id: z.string(), email: z.string() });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Which user a provider account signs in as, if an operator linked one. */
export async function findIdentity(
  db: Queryable,
  provider: string,
  subject: string,
): Promise<{ userId: string } | undefined> {
  const [row] = await select(
    db,
    z.object({ userId: z.string() }),
    `SELECT user_id AS "userId" FROM user_identities WHERE provider = $1 AND subject = $2`,
    [provider, subject],
  );
  return row;
}

/**
 * Links an identity to an existing user. An identity can belong to one user only: linking it again,
 * to anyone, leaves the first owner in place. A user that does not exist is a foreign key error.
 */
export async function linkIdentity(
  db: Queryable,
  v: { userId: string; provider: string; subject: string; label: string | null },
): Promise<'linked' | 'already_linked'> {
  const rows = await select(
    db,
    z.object({ id: z.string() }),
    `INSERT INTO user_identities (user_id, provider, subject, label) VALUES ($1,$2,$3,$4)
     ON CONFLICT (provider, subject) DO NOTHING RETURNING id`,
    [v.userId, v.provider, v.subject, v.label],
  );
  return rows.length > 0 ? 'linked' : 'already_linked';
}

/** The GitHub account an account signs in with, if any: for its picture on the dashboard. */
export async function findGithubSubject(
  db: Queryable,
  userId: string,
): Promise<string | undefined> {
  const [row] = await select(
    db,
    z.object({ subject: z.string() }),
    `SELECT subject FROM user_identities WHERE user_id = $1 AND provider = 'github' ORDER BY created_at LIMIT 1`,
    [userId],
  );
  return row?.subject;
}

export async function unlinkIdentity(
  db: Queryable,
  provider: string,
  subject: string,
): Promise<boolean> {
  const rows = await select(
    db,
    z.object({ id: z.string() }),
    `DELETE FROM user_identities WHERE provider = $1 AND subject = $2 RETURNING id`,
    [provider, subject],
  );
  return rows.length > 0;
}

/** A user by id or by email, for the operator tools. Never creates one. */
export async function findUserByRef(
  db: Queryable,
  ref: string,
): Promise<{ id: string; email: string } | undefined> {
  const [row] = UUID.test(ref)
    ? await select(db, userRow, `SELECT id, email FROM users WHERE id = $1`, [ref])
    : await select(db, userRow, `SELECT id, email FROM users WHERE email = $1`, [ref]);
  return row;
}

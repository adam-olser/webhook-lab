import { z } from 'zod';
import { findIdentity, linkIdentity } from './identities';
import { select, type Queryable } from './query';

export type SignUpResult =
  | { readonly kind: 'existing'; readonly userId: string }
  | { readonly kind: 'created'; readonly userId: string }
  | { readonly kind: 'full' };

/** One number for "someone is signing up", so signups are answered one after another. */
const SIGNUP_LOCK = 7_272_001;

/**
 * Signs a provider account in, creating an account for it the first time. In the caller's
 * transaction. A known identity gets its account whatever the cap; a new one is refused once there
 * are `maxAccounts` accounts. Signups take one lock, so two arrivals of the same person make one
 * account and the cap holds exactly. Signups are rare, so the lock costs nothing.
 */
export async function signUpIdentity(
  tx: Queryable,
  v: {
    provider: string;
    subject: string;
    label: string;
    email: string;
    maxAccounts: number;
  },
): Promise<SignUpResult> {
  await tx.query('SELECT pg_advisory_xact_lock($1)', [SIGNUP_LOCK]);
  const known = await findIdentity(tx, v.provider, v.subject);
  if (known) return { kind: 'existing', userId: known.userId };

  const [total] = await select(
    tx,
    z.object({ n: z.coerce.number() }),
    'SELECT count(*) AS n FROM users',
  );
  if ((total?.n ?? 0) >= v.maxAccounts) return { kind: 'full' };

  const [user] = await select(
    tx,
    z.object({ id: z.string() }),
    'INSERT INTO users (email) VALUES ($1) RETURNING id',
    [v.email],
  );
  if (!user) throw new Error('insert returned no row');
  await linkIdentity(tx, {
    userId: user.id,
    provider: v.provider,
    subject: v.subject,
    label: v.label,
  });
  return { kind: 'created', userId: user.id };
}

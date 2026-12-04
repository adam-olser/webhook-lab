import { generateApiKey } from '@webhook-lab/core';
import {
  createApiKey,
  createUserWithApiKey,
  findIdentity,
  findUserByRef,
  linkIdentity,
} from '@webhook-lab/db';
import type pg from 'pg';

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const GITHUB_ID = /^[1-9][0-9]{0,15}$/;

export type KeyResult =
  | { ok: true; key: string; userId: string; created: boolean }
  | { ok: false; reason: 'no_such_user' | 'bad_email' };

/**
 * A new API key for an existing user, found by email or id. A user is created only when the
 * operator says so (`--new-user`) and only from an email, so a typo cannot silently make a second,
 * empty account.
 */
export async function issueKey(
  pool: pg.Pool,
  pepper: string,
  v: { ref: string; newUser: boolean },
): Promise<KeyResult> {
  const k = generateApiKey(pepper);
  const row = { name: 'cli', prefix: k.prefix, keyHash: k.hash };
  const user = await findUserByRef(pool, v.ref);
  if (user) {
    await createApiKey(pool, { userId: user.id, ...row });
    return { ok: true, key: k.key, userId: user.id, created: false };
  }
  if (!v.newUser) return { ok: false, reason: 'no_such_user' };
  if (!EMAIL.test(v.ref)) return { ok: false, reason: 'bad_email' };
  const userId = await createUserWithApiKey(pool, { email: v.ref, keyName: row.name, ...row });
  return { ok: true, key: k.key, userId, created: true };
}

export type LinkResult =
  | { ok: true; userId: string; githubId: string; status: 'linked' | 'already_yours' }
  | {
      ok: false;
      reason: 'no_such_user' | 'bad_github_id' | 'login_not_found' | 'linked_to_another_user';
    };

/**
 * Binds a GitHub account (by its immutable numeric id, or by a login that is looked up once) to an
 * existing user, so that account can sign in as that user. Never creates a user. An account already
 * linked to someone else is refused, and the first owner stays.
 */
export async function linkGithub(
  pool: pg.Pool,
  v: {
    ref: string;
    github: { id: string } | { login: string };
    lookup: (login: string) => Promise<{ id: string; login: string } | undefined>;
  },
): Promise<LinkResult> {
  const user = await findUserByRef(pool, v.ref);
  if (!user) return { ok: false, reason: 'no_such_user' };

  let githubId: string;
  let label: string | null = null;
  if ('id' in v.github) {
    if (!GITHUB_ID.test(v.github.id)) return { ok: false, reason: 'bad_github_id' };
    githubId = v.github.id;
  } else {
    const found = await v.lookup(v.github.login);
    if (!found) return { ok: false, reason: 'login_not_found' };
    githubId = found.id;
    label = found.login;
  }

  const existing = await findIdentity(pool, 'github', githubId);
  if (existing)
    return existing.userId === user.id
      ? { ok: true, userId: user.id, githubId, status: 'already_yours' }
      : { ok: false, reason: 'linked_to_another_user' };
  const linked = await linkIdentity(pool, {
    userId: user.id,
    provider: 'github',
    subject: githubId,
    label,
  });
  return linked === 'linked'
    ? { ok: true, userId: user.id, githubId, status: 'linked' }
    : { ok: false, reason: 'linked_to_another_user' };
}

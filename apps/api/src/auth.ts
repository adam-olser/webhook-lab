import {
  AppError,
  hasCsrfHeader,
  hashApiKeySecret,
  hashSessionToken,
  isSameOrigin,
  parseApiKey,
  safeEqual,
  sessionState,
  shouldTouch,
} from '@webhook-lab/core';
import { findApiKey, findSessionByTokenHash, touchApiKey, touchSession } from '@webhook-lab/db';
import type { FastifyRequest } from 'fastify';
import type pg from 'pg';

export const SESSION_COOKIE = '__Host-session';

export interface AuthInfo {
  readonly via: 'key' | 'session';
  readonly sessionId?: string;
}
const infos = new WeakMap<FastifyRequest, AuthInfo>();
/** How the request authenticated, for the few routes that care (who am I, which session is mine). */
export const authInfo = (req: FastifyRequest): AuthInfo | undefined => infos.get(req);

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const one = (v: string | string[] | undefined): string | undefined =>
  typeof v === 'string' ? v : undefined;

/**
 * A browser request that carries a session cookie and changes something must come from the site
 * itself: the exact Origin and the dashboard's custom header (ADR 15, CSRF).
 */
export function requireSameSite(req: FastifyRequest, publicUrl: string): void {
  if (!UNSAFE.has(req.method)) return;
  if (
    !isSameOrigin(one(req.headers.origin), publicUrl) ||
    !hasCsrfHeader(one(req.headers['x-requested-with']))
  )
    throw new AppError('FORBIDDEN');
}

/**
 * Bearer `whk_<prefix>_<secret>` first: lookup by prefix, constant-time compare of the keyed hash.
 * Without an Authorization header, a session cookie, when a public url is configured. A Bearer
 * header is authoritative: a bad key is refused even if a cookie is also present.
 */
export function createAuthenticator(
  pool: pg.Pool,
  pepper: string,
  opts: { publicUrl?: string; clock?: () => number } = {},
) {
  const clock = opts.clock ?? Date.now;
  return async (req: FastifyRequest): Promise<string> => {
    const header = req.headers.authorization;
    if (header !== undefined) {
      const parsed = header.startsWith('Bearer ') ? parseApiKey(header.slice(7)) : undefined;
      if (!parsed) throw new AppError('UNAUTHORIZED');
      const row = await findApiKey(pool, parsed.prefix);
      if (!row || !safeEqual(row.key_hash, hashApiKeySecret(parsed.secret, pepper))) {
        throw new AppError('UNAUTHORIZED');
      }
      await touchApiKey(pool, row.id);
      infos.set(req, { via: 'key' });
      return row.user_id;
    }

    const token = req.cookies[SESSION_COOKIE];
    if (token === undefined || opts.publicUrl === undefined) throw new AppError('UNAUTHORIZED');
    requireSameSite(req, opts.publicUrl);
    const row = await findSessionByTokenHash(pool, hashSessionToken(token));
    const now = clock();
    if (
      !row ||
      sessionState(
        {
          createdAt: row.createdAt.getTime(),
          lastSeenAt: row.lastSeenAt.getTime(),
          expiresAt: row.expiresAt.getTime(),
          revokedAt: row.revokedAt?.getTime() ?? null,
        },
        now,
      ) !== 'active'
    )
      throw new AppError('UNAUTHORIZED');
    if (shouldTouch(row.lastSeenAt.getTime(), now)) await touchSession(pool, row.id, new Date(now));
    infos.set(req, { via: 'session', sessionId: row.id });
    return row.userId;
  };
}

import { AppError, hashApiKeySecret, parseApiKey, safeEqual } from '@webhook-lab/core';
import { findApiKey, touchApiKey } from '@webhook-lab/db';
import type { FastifyRequest } from 'fastify';
import type pg from 'pg';

/** Bearer `whk_<prefix>_<secret>`: lookup by prefix, constant-time compare of the keyed hash. */
export function createAuthenticator(pool: pg.Pool, pepper: string) {
  return async (req: FastifyRequest): Promise<string> => {
    const header = req.headers.authorization;
    const parsed =
      header?.startsWith('Bearer ') === true ? parseApiKey(header.slice(7)) : undefined;
    if (!parsed) throw new AppError('UNAUTHORIZED');
    const row = await findApiKey(pool, parsed.prefix);
    if (!row || !safeEqual(row.key_hash, hashApiKeySecret(parsed.secret, pepper))) {
      throw new AppError('UNAUTHORIZED');
    }
    await touchApiKey(pool, row.id);
    return row.user_id;
  };
}

import { z } from 'zod';
import { select, type Queryable } from './query';

const iso = z.date().transform((d) => d.toISOString());

export const apiKeySchema = z.object({
  id: z.string(),
  name: z.string(),
  prefix: z.string(),
  lastUsedAt: iso.nullable(),
  revokedAt: iso.nullable(),
  createdAt: iso,
});

const COLS = `id, name, prefix, last_used_at AS "lastUsedAt", revoked_at AS "revokedAt", created_at AS "createdAt"`;

export async function createApiKey(
  db: Queryable,
  v: { userId: string; name: string; prefix: string; keyHash: string },
) {
  const [row] = await select(
    db,
    apiKeySchema,
    `INSERT INTO api_keys (user_id, name, prefix, key_hash) VALUES ($1,$2,$3,$4) RETURNING ${COLS}`,
    [v.userId, v.name, v.prefix, v.keyHash],
  );
  if (!row) throw new Error('insert returned no row');
  return row;
}

export const listApiKeys = (db: Queryable, userId: string) =>
  select(
    db,
    apiKeySchema,
    `SELECT ${COLS} FROM api_keys WHERE user_id = $1 ORDER BY created_at DESC, id DESC`,
    [userId],
  );

export async function revokeApiKey(db: Queryable, userId: string, id: string): Promise<boolean> {
  const rows = await select(
    db,
    z.object({ id: z.string() }),
    `UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING id`,
    [id, userId],
  );
  return rows.length > 0;
}

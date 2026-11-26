import { z } from 'zod';
import { select, type Queryable } from './query';
import { page } from './page';

const iso = z.date().transform((d) => d.toISOString());
const isoOrNull = iso.nullable();

export const sourceSchema = z.object({
  id: z.string(),
  name: z.string(),
  ingestKey: z.string(),
  signed: z.boolean(),
  createdAt: iso,
  archivedAt: isoOrNull,
});
export const endpointSchema = z.object({
  id: z.string(),
  name: z.string(),
  targetUrl: z.string(),
  isActive: z.boolean(),
  disabledReason: z.string().nullable(),
  createdAt: iso,
  archivedAt: isoOrNull,
});
export const subscriptionSchema = z.object({
  sourceId: z.string(),
  endpointId: z.string(),
  eventTypeFilter: z.string().nullable(),
});
const SOURCE_COLS = `id, name, ingest_key AS "ingestKey", verify_secret_encrypted IS NOT NULL AS signed,
  created_at AS "createdAt", archived_at AS "archivedAt"`;
const ENDPOINT_COLS = `id, name, target_url AS "targetUrl", is_active AS "isActive",
  disabled_reason AS "disabledReason", created_at AS "createdAt", archived_at AS "archivedAt"`;
/* ---------- sources ---------- */
export async function createSource(
  db: Queryable,
  v: { userId: string; name: string; ingestKey: string; verifySecretEncrypted: string | null },
) {
  const [row] = await select(
    db,
    sourceSchema,
    `INSERT INTO sources (user_id, name, ingest_key, verify_secret_encrypted)
     VALUES ($1,$2,$3,$4) RETURNING ${SOURCE_COLS}`,
    [v.userId, v.name, v.ingestKey, v.verifySecretEncrypted],
  );
  if (!row) throw new Error('insert returned no row');
  return row;
}
export const listSources = (db: Queryable, userId: string, limit: number, cursor?: string) =>
  page(
    db,
    sourceSchema,
    SOURCE_COLS,
    'sources',
    'created_at',
    'user_id = $1 AND archived_at IS NULL',
    [userId],
    limit,
    cursor,
    'createdAt',
  );
export async function getSource(db: Queryable, userId: string, id: string) {
  const [row] = await select(
    db,
    sourceSchema,
    `SELECT ${SOURCE_COLS} FROM sources WHERE id = $1 AND user_id = $2 AND archived_at IS NULL`,
    [id, userId],
  );
  return row;
}
export async function updateSource(
  db: Queryable,
  userId: string,
  id: string,
  v: { name?: string | undefined },
) {
  const [row] = await select(
    db,
    sourceSchema,
    `UPDATE sources SET name = COALESCE($3, name) WHERE id = $1 AND user_id = $2 AND archived_at IS NULL RETURNING ${SOURCE_COLS}`,
    [id, userId, v.name ?? null],
  );
  return row;
}
export async function rotateSourceSecret(
  db: Queryable,
  userId: string,
  id: string,
  newEncrypted: string,
  graceHours = 24,
) {
  const [row] = await select(
    db,
    sourceSchema,
    `UPDATE sources SET previous_verify_secret_encrypted = verify_secret_encrypted,
            previous_secret_expires_at = CASE WHEN verify_secret_encrypted IS NULL THEN NULL
                                              ELSE now() + ($4::int * interval '1 hour') END,
            verify_secret_encrypted = $3
     WHERE id = $1 AND user_id = $2 AND archived_at IS NULL RETURNING ${SOURCE_COLS}`,
    [id, userId, newEncrypted, graceHours],
  );
  return row;
}
export async function archiveSource(db: Queryable, userId: string, id: string): Promise<boolean> {
  const rows = await select(
    db,
    z.object({ id: z.string() }),
    `UPDATE sources SET archived_at = now() WHERE id = $1 AND user_id = $2 AND archived_at IS NULL RETURNING id`,
    [id, userId],
  );
  return rows.length > 0;
}

/* ---------- endpoints ---------- */
export async function createEndpoint(
  db: Queryable,
  v: { userId: string; name: string; targetUrl: string; signingSecretEncrypted: string },
) {
  const [row] = await select(
    db,
    endpointSchema,
    `INSERT INTO endpoints (user_id, name, target_url, signing_secret_encrypted)
     VALUES ($1,$2,$3,$4) RETURNING ${ENDPOINT_COLS}`,
    [v.userId, v.name, v.targetUrl, v.signingSecretEncrypted],
  );
  if (!row) throw new Error('insert returned no row');
  return row;
}
export const listEndpoints = (db: Queryable, userId: string, limit: number, cursor?: string) =>
  page(
    db,
    endpointSchema,
    ENDPOINT_COLS,
    'endpoints',
    'created_at',
    'user_id = $1 AND archived_at IS NULL',
    [userId],
    limit,
    cursor,
    'createdAt',
  );
export async function getEndpoint(db: Queryable, userId: string, id: string) {
  const [row] = await select(
    db,
    endpointSchema,
    `SELECT ${ENDPOINT_COLS} FROM endpoints WHERE id = $1 AND user_id = $2 AND archived_at IS NULL`,
    [id, userId],
  );
  return row;
}
export async function updateEndpoint(
  db: Queryable,
  userId: string,
  id: string,
  v: { name?: string | undefined; targetUrl?: string | undefined; isActive?: boolean | undefined },
) {
  const [row] = await select(
    db,
    endpointSchema,
    `UPDATE endpoints SET name = COALESCE($3, name), target_url = COALESCE($4, target_url),
            is_active = COALESCE($5, is_active),
            disabled_reason = CASE WHEN $5 IS NULL THEN disabled_reason WHEN $5 THEN NULL ELSE 'manual' END
     WHERE id = $1 AND user_id = $2 AND archived_at IS NULL RETURNING ${ENDPOINT_COLS}`,
    [id, userId, v.name ?? null, v.targetUrl ?? null, v.isActive ?? null],
  );
  return row;
}
export async function rotateEndpointSecret(
  db: Queryable,
  userId: string,
  id: string,
  newEncrypted: string,
  graceHours = 24,
) {
  const [row] = await select(
    db,
    endpointSchema,
    `UPDATE endpoints SET previous_signing_secret_encrypted = signing_secret_encrypted,
            previous_secret_expires_at = now() + ($4::int * interval '1 hour'),
            signing_secret_encrypted = $3
     WHERE id = $1 AND user_id = $2 AND archived_at IS NULL RETURNING ${ENDPOINT_COLS}`,
    [id, userId, newEncrypted, graceHours],
  );
  return row;
}
/** Archive and cancel its pending deliveries (Routing → Delivery command). */
export async function archiveEndpoint(db: Queryable, userId: string, id: string): Promise<boolean> {
  const rows = await select(
    db,
    z.object({ id: z.string() }),
    `UPDATE endpoints SET archived_at = now(), is_active = false WHERE id = $1 AND user_id = $2 AND archived_at IS NULL RETURNING id`,
    [id, userId],
  );
  if (rows.length === 0) return false;
  await db.query(
    `UPDATE deliveries SET status = 'cancelled', next_attempt_at = NULL, last_error = 'endpoint archived'
     WHERE endpoint_id = $1 AND status = 'pending'`,
    [id],
  );
  return true;
}

/* ---------- subscriptions ---------- */
export async function putSubscription(
  db: Queryable,
  userId: string,
  sourceId: string,
  endpointId: string,
  filter: string | null,
) {
  const [row] = await select(
    db,
    subscriptionSchema,
    `INSERT INTO subscriptions (source_id, endpoint_id, event_type_filter)
     SELECT s.id, e.id, $4 FROM sources s, endpoints e
      WHERE s.id = $1 AND e.id = $2 AND s.user_id = $3 AND e.user_id = $3
        AND s.archived_at IS NULL AND e.archived_at IS NULL
     ON CONFLICT (source_id, endpoint_id) DO UPDATE SET event_type_filter = EXCLUDED.event_type_filter
     RETURNING source_id AS "sourceId", endpoint_id AS "endpointId", event_type_filter AS "eventTypeFilter"`,
    [sourceId, endpointId, userId, filter],
  );
  return row;
}
export async function deleteSubscription(
  db: Queryable,
  userId: string,
  sourceId: string,
  endpointId: string,
): Promise<boolean> {
  const rows = await select(
    db,
    z.object({ source_id: z.string() }),
    `DELETE FROM subscriptions sub USING sources s WHERE sub.source_id = $1 AND sub.endpoint_id = $2
       AND s.id = sub.source_id AND s.user_id = $3 RETURNING sub.source_id`,
    [sourceId, endpointId, userId],
  );
  return rows.length > 0;
}

/* ---------- identity ---------- */
const apiKeyRow = z.object({ id: z.string(), user_id: z.string(), key_hash: z.string() });
export async function findApiKey(db: Queryable, prefix: string) {
  const [row] = await select(
    db,
    apiKeyRow,
    `SELECT id, user_id, key_hash FROM api_keys WHERE prefix = $1 AND revoked_at IS NULL`,
    [prefix],
  );
  return row;
}
export async function touchApiKey(db: Queryable, id: string): Promise<void> {
  await db.query(`UPDATE api_keys SET last_used_at = now() WHERE id = $1`, [id]);
}
export async function createUserWithApiKey(
  db: Queryable,
  v: { email: string; keyName: string; prefix: string; keyHash: string },
): Promise<string> {
  const [user] = await select(
    db,
    z.object({ id: z.string() }),
    `INSERT INTO users (email) VALUES ($1) ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id`,
    [v.email],
  );
  if (!user) throw new Error('user upsert returned no row');
  await db.query(`INSERT INTO api_keys (user_id, name, prefix, key_hash) VALUES ($1,$2,$3,$4)`, [
    user.id,
    v.keyName,
    v.prefix,
    v.keyHash,
  ]);
  return user.id;
}

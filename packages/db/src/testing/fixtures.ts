import {
  endpointIdSchema,
  eventIdSchema,
  sourceIdSchema,
  type EndpointId,
  type EventId,
  type SourceId,
} from '@webhook-lab/core';
import type { Queryable } from '../sql/query';

export interface Seed {
  userId: string;
  sourceId: SourceId;
  endpointId: EndpointId;
  eventId: EventId;
}

async function id(client: Queryable, sql: string, params: unknown[] = []): Promise<string> {
  const res = await client.query(sql, params);
  const row = res.rows[0];
  if (typeof row?.id !== 'string') throw new Error('fixture insert returned no row');
  return row.id;
}

/** One user, source, endpoint and event; the shape every delivery test starts from. */
export async function seedBase(
  client: Queryable,
  targetUrl = 'https://example.com/hook',
  signingSecretEncrypted = 'v1:x',
): Promise<Seed> {
  await client.query('TRUNCATE users CASCADE');
  const userId = await id(
    client,
    `INSERT INTO users (email) VALUES ('t@example.com') RETURNING id`,
  );
  const sourceId = await id(
    client,
    `INSERT INTO sources (user_id, name, ingest_key) VALUES ($1, 's', 'ingest-key') RETURNING id`,
    [userId],
  );
  const endpointId = await id(
    client,
    `INSERT INTO endpoints (user_id, name, target_url, signing_secret_encrypted)
     VALUES ($1, 'e', $2, $3) RETURNING id`,
    [userId, targetUrl, signingSecretEncrypted],
  );
  await client.query(`INSERT INTO subscriptions (source_id, endpoint_id) VALUES ($1, $2)`, [
    sourceId,
    endpointId,
  ]);
  const eventId = await id(
    client,
    `INSERT INTO events (source_id, raw_body) VALUES ($1, '\\x7b7d') RETURNING id`,
    [sourceId],
  );
  return {
    userId,
    sourceId: sourceIdSchema.parse(sourceId),
    endpointId: endpointIdSchema.parse(endpointId),
    eventId: eventIdSchema.parse(eventId),
  };
}

import {
  endpointIdSchema,
  eventIdSchema,
  sourceIdSchema,
  type DeliveryId,
  type EventId,
  type SourceId,
} from '@webhook-lab/core';
import { z } from 'zod';
import { select, type Queryable } from './query';
import { scheduleDeliveries } from './deliveries';
import { insertOutbox } from './outbox';

const idRow = z.object({ id: eventIdSchema });
const sourceRow = z.object({
  id: sourceIdSchema,
  verify_secret_encrypted: z.string().nullable(),
  previous_verify_secret_encrypted: z.string().nullable(),
  previous_valid: z.boolean(),
});
const endpointRow = z.object({ endpoint_id: endpointIdSchema });

export type SourceForIngest = z.infer<typeof sourceRow>;

/** The source behind an ingest key, or undefined when missing or archived. */
export async function findSourceByIngestKey(
  db: Queryable,
  ingestKey: string,
): Promise<SourceForIngest | undefined> {
  const [row] = await select(
    db,
    sourceRow,
    `SELECT id, verify_secret_encrypted, previous_verify_secret_encrypted,
            COALESCE(previous_secret_expires_at > now(), false) AS previous_valid
       FROM sources WHERE ingest_key = $1 AND archived_at IS NULL`,
    [ingestKey],
  );
  return row;
}

export interface IngestInput {
  readonly sourceId: SourceId;
  /** Only set for signed sources: an unsigned sender could choose it to poison dedupe. */
  readonly externalEventId: string | undefined;
  readonly rawBody: Buffer;
  readonly contentType: string | undefined;
  readonly payload: unknown;
  readonly eventType: string | undefined;
  readonly headers: Record<string, string>;
  readonly requestId: string | undefined;
  readonly attemptLimit: number;
}

export type IngestResult =
  | { readonly kind: 'accepted'; readonly eventId: EventId; readonly deliveryIds: DeliveryId[] }
  | { readonly kind: 'duplicate'; readonly eventId: EventId };

/** Event plus its deliveries, in the caller's transaction (ingest step 5). */
export async function ingestEvent(db: Queryable, i: IngestInput): Promise<IngestResult> {
  // ON CONFLICT instead of catching the violation: an error would abort the transaction.
  const [event] = await select(
    db,
    idRow,
    `INSERT INTO events (source_id, event_type, external_event_id, content_type, raw_body, payload, headers, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (source_id, external_event_id) WHERE external_event_id IS NOT NULL DO NOTHING
     RETURNING id`,
    [
      i.sourceId,
      i.eventType ?? null,
      i.externalEventId ?? null,
      i.contentType ?? null,
      i.rawBody,
      i.payload === undefined ? null : JSON.stringify(i.payload),
      JSON.stringify(i.headers),
      i.requestId ?? null,
    ],
  );
  if (!event) {
    const [existing] = await select(
      db,
      idRow,
      `SELECT id FROM events WHERE source_id = $1 AND external_event_id = $2`,
      [i.sourceId, i.externalEventId ?? null],
    );
    if (!existing) throw new Error('duplicate event vanished');
    return { kind: 'duplicate', eventId: existing.id };
  }

  const endpoints = await select(
    db,
    endpointRow,
    `SELECT s.endpoint_id FROM subscriptions s
       JOIN endpoints e ON e.id = s.endpoint_id
      WHERE s.source_id = $1 AND e.is_active AND e.archived_at IS NULL
        AND (s.event_type_filter IS NULL OR s.event_type_filter = $2)`,
    [i.sourceId, i.eventType ?? null],
  );
  const deliveryIds = await scheduleDeliveries(
    db,
    event.id,
    endpoints.map((e) => e.endpoint_id),
    i.attemptLimit,
  );
  await insertOutbox(db, deliveryIds);
  return { kind: 'accepted', eventId: event.id, deliveryIds };
}

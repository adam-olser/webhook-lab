import { z } from 'zod';
import { select, type Queryable } from './query';
import { scheduleDeliveries } from './deliveries';

const idRow = z.object({ id: z.string() });
const sourceRow = z.object({ id: z.string() });
const endpointRow = z.object({ endpoint_id: z.string() });

export interface IngestInput {
  readonly ingestKey: string;
  readonly rawBody: Buffer;
  readonly contentType: string | undefined;
  readonly payload: unknown;
  readonly eventType: string | undefined;
  readonly headers: Record<string, string>;
  readonly requestId: string | undefined;
  readonly attemptLimit: number;
}

export type IngestResult =
  | { readonly kind: 'source_not_found' }
  | { readonly kind: 'accepted'; readonly eventId: string; readonly deliveryIds: string[] };

/** Event plus its deliveries, in the caller's transaction (ingest step 5). */
export async function ingestEvent(db: Queryable, i: IngestInput): Promise<IngestResult> {
  const [source] = await select(
    db,
    sourceRow,
    `SELECT id FROM sources WHERE ingest_key = $1 AND archived_at IS NULL`,
    [i.ingestKey],
  );
  if (!source) return { kind: 'source_not_found' };

  const [event] = await select(
    db,
    idRow,
    `INSERT INTO events (source_id, event_type, content_type, raw_body, payload, headers, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [
      source.id,
      i.eventType ?? null,
      i.contentType ?? null,
      i.rawBody,
      i.payload === undefined ? null : JSON.stringify(i.payload),
      JSON.stringify(i.headers),
      i.requestId ?? null,
    ],
  );
  if (!event) throw new Error('event insert returned no row');

  const endpoints = await select(
    db,
    endpointRow,
    `SELECT s.endpoint_id FROM subscriptions s
       JOIN endpoints e ON e.id = s.endpoint_id
      WHERE s.source_id = $1 AND e.is_active AND e.archived_at IS NULL
        AND (s.event_type_filter IS NULL OR s.event_type_filter = $2)`,
    [source.id, i.eventType ?? null],
  );
  const deliveryIds = await scheduleDeliveries(
    db,
    event.id,
    endpoints.map((e) => e.endpoint_id),
    i.attemptLimit,
  );
  return { kind: 'accepted', eventId: event.id, deliveryIds };
}

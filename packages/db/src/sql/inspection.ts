import { z } from 'zod';
import { page } from './page';
import { select, type Queryable } from './query';

const iso = z.date().transform((d) => d.toISOString());
const isoOrNull = iso.nullable();

export const eventSchema = z.object({
  id: z.string(),
  sourceId: z.string(),
  eventType: z.string().nullable(),
  externalEventId: z.string().nullable(),
  contentType: z.string().nullable(),
  receivedAt: iso,
});
export const eventDetailSchema = eventSchema.extend({
  payload: z.unknown(),
  headers: z.unknown(),
  requestId: z.string().nullable(),
});
export const deliverySchema = z.object({
  id: z.string(),
  eventId: z.string(),
  /** The source the event came from; the endpoint is where it went. */
  sourceId: z.string(),
  endpointId: z.string(),
  status: z.string(),
  attemptCount: z.number().int(),
  attemptLimit: z.number().int(),
  nextAttemptAt: isoOrNull,
  lastError: z.string().nullable(),
  createdAt: iso,
});
export const attemptSchema = z.object({
  attemptNumber: z.number().int(),
  trigger: z.string(),
  requestStartedAt: iso,
  responseStatus: z.number().int().nullable(),
  responseBodyExcerpt: z.string().nullable(),
  errorCategory: z.string().nullable(),
  errorMessage: z.string().nullable(),
  durationMs: z.number().int().nullable(),
});

const EVENT_COLS = `id, source_id AS "sourceId", event_type AS "eventType",
  external_event_id AS "externalEventId", content_type AS "contentType", received_at AS "receivedAt"`;
const DELIVERY_COLS = `id, event_id AS "eventId", endpoint_id AS "endpointId", status,
  (SELECT e.source_id FROM events e WHERE e.id = deliveries.event_id) AS "sourceId",
  attempt_count AS "attemptCount", attempt_limit AS "attemptLimit",
  next_attempt_at AS "nextAttemptAt", last_error AS "lastError", created_at AS "createdAt"`;

/* ---------- inspection (read side) ---------- */
export const listEvents = (
  db: Queryable,
  userId: string,
  limit: number,
  cursor?: string,
  sourceId?: string,
) =>
  page(
    db,
    eventSchema,
    EVENT_COLS,
    'events',
    'received_at',
    `source_id IN (SELECT id FROM sources WHERE user_id = $1) AND ($2::uuid IS NULL OR source_id = $2)`,
    [userId, sourceId ?? null],
    limit,
    cursor,
    'receivedAt',
  );
export async function getEvent(db: Queryable, userId: string, id: string) {
  const [row] = await select(
    db,
    eventDetailSchema,
    `SELECT ${EVENT_COLS}, payload, headers, request_id AS "requestId" FROM events
      WHERE id = $1 AND source_id IN (SELECT id FROM sources WHERE user_id = $2)`,
    [id, userId],
  );
  return row;
}
export const listDeliveries = (
  db: Queryable,
  userId: string,
  limit: number,
  f: {
    cursor?: string | undefined;
    status?: string | undefined;
    endpointId?: string | undefined;
    eventId?: string | undefined;
  },
) =>
  page(
    db,
    deliverySchema,
    DELIVERY_COLS,
    'deliveries',
    'created_at',
    `endpoint_id IN (SELECT id FROM endpoints WHERE user_id = $1)
     AND ($2::text IS NULL OR status = $2) AND ($3::uuid IS NULL OR endpoint_id = $3) AND ($4::uuid IS NULL OR event_id = $4)`,
    [userId, f.status ?? null, f.endpointId ?? null, f.eventId ?? null],
    limit,
    f.cursor,
    'createdAt',
  );
export async function getDelivery(db: Queryable, userId: string, id: string) {
  const [row] = await select(
    db,
    deliverySchema,
    `SELECT ${DELIVERY_COLS} FROM deliveries WHERE id = $1 AND endpoint_id IN (SELECT id FROM endpoints WHERE user_id = $2)`,
    [id, userId],
  );
  return row;
}
export const listAttempts = (db: Queryable, deliveryId: string) =>
  select(
    db,
    attemptSchema,
    `SELECT attempt_number AS "attemptNumber", trigger, request_started_at AS "requestStartedAt",
            response_status AS "responseStatus", response_body_excerpt AS "responseBodyExcerpt",
            error_category AS "errorCategory", error_message AS "errorMessage", duration_ms AS "durationMs"
       FROM delivery_attempts WHERE delivery_id = $1 ORDER BY attempt_number`,
    [deliveryId],
  );
export async function deliveryStats(
  db: Queryable,
  userId: string,
): Promise<Record<string, number>> {
  const rows = await select(
    db,
    z.object({ status: z.string(), n: z.coerce.number() }),
    `SELECT status, count(*) AS n FROM deliveries
      WHERE endpoint_id IN (SELECT id FROM endpoints WHERE user_id = $1) GROUP BY status`,
    [userId],
  );
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}

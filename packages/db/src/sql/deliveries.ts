import {
  deliveryIdSchema,
  type DeliveryId,
  type EndpointId,
  type EventId,
} from '@webhook-lab/core';
import { z } from 'zod';
import { select, type Queryable } from './query';

const claimed = z.object({
  attempt_count: z.number().int(),
  attempt_limit: z.number().int(),
  pending_trigger: z.enum(['initial', 'retry', 'replay']),
});
const idRow = z.object({ id: z.string() });
const deliveryRow = z.object({ id: deliveryIdSchema });

export type ClaimResult =
  | {
      readonly kind: 'claimed';
      readonly attemptNumber: number;
      readonly attemptLimit: number;
      readonly trigger: 'initial' | 'retry' | 'replay';
    }
  | { readonly kind: 'exhausted' }
  | { readonly kind: 'unavailable' };

const DUE_OR_EXPIRED = `((status = 'pending' AND next_attempt_at <= now())
  OR (status = 'processing' AND locked_until < now()))`;

/** One guarded statement decides who runs (rules §3.12, ADR 3). */
export async function claimDelivery(
  db: Queryable,
  id: DeliveryId,
  leaseSeconds = 60,
): Promise<ClaimResult> {
  const [row] = await select(
    db,
    claimed,
    `UPDATE deliveries
       SET status = 'processing',
           locked_until = now() + ($2::int * interval '1 second'),
           attempt_count = attempt_count + 1
     WHERE id = $1 AND attempt_count < attempt_limit AND ${DUE_OR_EXPIRED}
     RETURNING attempt_count, attempt_limit, pending_trigger`,
    [id, leaseSeconds],
  );
  if (row) {
    return {
      kind: 'claimed',
      attemptNumber: row.attempt_count,
      attemptLimit: row.attempt_limit,
      trigger: row.pending_trigger,
    };
  }
  const failed = await select(
    db,
    idRow,
    `UPDATE deliveries
       SET status = 'failed', next_attempt_at = NULL, locked_until = NULL,
           last_error = 'attempt limit reached'
     WHERE id = $1 AND attempt_count >= attempt_limit AND ${DUE_OR_EXPIRED}
     RETURNING id`,
    [id],
  );
  return failed.length > 0 ? { kind: 'exhausted' } : { kind: 'unavailable' };
}

export interface AttemptRecord {
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly responseStatus?: number | undefined;
  readonly responseHeaders?: Record<string, string> | undefined;
  readonly responseBodyExcerpt?: string | undefined;
  readonly errorCategory?:
    'dns' | 'connect' | 'tls' | 'timeout' | 'blocked_ssrf' | 'http' | undefined;
  readonly errorMessage?: string | undefined;
  readonly durationMs: number;
}

export type Transition =
  | { readonly next: 'succeeded' }
  | { readonly next: 'pending'; readonly nextAttemptInMs: number }
  | { readonly next: 'failed'; readonly reason: string; readonly deactivateEndpoint?: true };

/**
 * Inserts the attempt and applies the decision in the caller's transaction. Returns false when the
 * guard did not match (another worker took over): the caller must roll back and stop.
 */
export async function recordAttempt(
  db: Queryable,
  d: { id: DeliveryId; attemptNumber: number; trigger: string },
  a: AttemptRecord,
  t: Transition,
): Promise<boolean> {
  const updated = await select(
    db,
    idRow,
    `UPDATE deliveries
       SET status = $3,
           next_attempt_at = CASE WHEN $3 = 'pending' THEN now() + ($4::bigint * interval '1 millisecond') END,
           locked_until = NULL,
           pending_trigger = CASE WHEN $3 = 'pending' THEN 'retry' ELSE pending_trigger END,
           last_error = $5
     WHERE id = $1 AND status = 'processing' AND attempt_count = $2
     RETURNING id`,
    [
      d.id,
      d.attemptNumber,
      t.next,
      t.next === 'pending' ? t.nextAttemptInMs : null,
      t.next === 'failed' ? t.reason : (a.errorMessage ?? null),
    ],
  );
  if (updated.length === 0) return false;
  await db.query(
    `INSERT INTO delivery_attempts
       (delivery_id, attempt_number, trigger, request_started_at, request_finished_at,
        response_status, response_headers, response_body_excerpt, error_category, error_message, duration_ms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      d.id,
      d.attemptNumber,
      d.trigger,
      a.startedAt,
      a.finishedAt,
      a.responseStatus ?? null,
      a.responseHeaders ? JSON.stringify(a.responseHeaders) : null,
      a.responseBodyExcerpt ?? null,
      a.errorCategory ?? null,
      a.errorMessage ?? null,
      a.durationMs,
    ],
  );
  if (t.next === 'failed' && t.deactivateEndpoint) {
    await db.query(
      `UPDATE endpoints SET is_active = false, disabled_reason = 'gone_410'
       WHERE id = (SELECT endpoint_id FROM deliveries WHERE id = $1)`,
      [d.id],
    );
  }
  return true;
}

/** Replay: finished deliveries return to pending with a fresh attempt budget. */
export async function replayDelivery(
  db: Queryable,
  id: string,
  maxAttempts: number,
): Promise<boolean> {
  const rows = await select(
    db,
    idRow,
    `UPDATE deliveries
       SET status = 'pending', next_attempt_at = now(), locked_until = NULL,
           pending_trigger = 'replay', attempt_limit = attempt_count + $2
     WHERE id = $1 AND status IN ('succeeded','failed','cancelled')
     RETURNING id`,
    [id, maxAttempts],
  );
  return rows.length > 0;
}

/** Creates pending deliveries for an event; runs inside the ingest transaction. */
export async function scheduleDeliveries(
  db: Queryable,
  eventId: EventId,
  endpointIds: readonly EndpointId[],
  attemptLimit: number,
): Promise<DeliveryId[]> {
  if (endpointIds.length === 0) return [];
  const rows = await select(
    db,
    deliveryRow,
    `INSERT INTO deliveries (event_id, endpoint_id, attempt_limit)
     SELECT $1, unnest($2::uuid[]), $3
     ON CONFLICT (event_id, endpoint_id) DO NOTHING
     RETURNING id`,
    [eventId, endpointIds, attemptLimit],
  );
  return rows.map((r) => r.id);
}

/** Ids of deliveries that are due or whose lease expired; the claim still decides. */
export async function dueDeliveryIds(db: Queryable, limit: number): Promise<DeliveryId[]> {
  const rows = await select(
    db,
    deliveryRow,
    `SELECT id FROM deliveries WHERE ${DUE_OR_EXPIRED} ORDER BY next_attempt_at NULLS LAST LIMIT $1`,
    [limit],
  );
  return rows.map((r) => r.id);
}

/** Endpoint went inactive after the claim: cancel without sending (guarded by the lease). */
export async function cancelClaimed(
  db: Queryable,
  id: string,
  attemptNumber: number,
): Promise<boolean> {
  const rows = await select(
    db,
    idRow,
    `UPDATE deliveries
       SET status = 'cancelled', next_attempt_at = NULL, locked_until = NULL,
           last_error = 'endpoint inactive'
     WHERE id = $1 AND status = 'processing' AND attempt_count = $2
     RETURNING id`,
    [id, attemptNumber],
  );
  return rows.length > 0;
}

/**
 * Retention: the only hard delete besides deleting an account (rules §3.14). Removes finished
 * history older than `days` (`limitedDays` for accounts with limits, which keep less), never
 * anything still in flight, in FK order. Returns the number of events removed.
 */
export async function purgeOldEvents(
  db: Queryable,
  days: number,
  limitedDays: number,
): Promise<number> {
  const old = `SELECT e.id FROM events e
     JOIN sources s ON s.id = e.source_id JOIN users u ON u.id = s.user_id
     WHERE e.received_at < now() - (CASE WHEN u.unlimited THEN $1::int ELSE $2::int END * interval '1 day')
       AND NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.event_id = e.id AND d.status IN ('pending','processing'))`;
  await db.query(
    `DELETE FROM delivery_attempts WHERE delivery_id IN (SELECT id FROM deliveries WHERE event_id IN (${old}))`,
    [days, limitedDays],
  );
  await db.query(`DELETE FROM deliveries WHERE event_id IN (${old})`, [days, limitedDays]);
  const rows = await select(db, idRow, `DELETE FROM events WHERE id IN (${old}) RETURNING id`, [
    days,
    limitedDays,
  ]);
  return rows.length;
}

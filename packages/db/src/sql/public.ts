import { z } from 'zod';
import { select, type Queryable } from './query';

/**
 * Everything the unauthenticated /public routes may read, and nothing more: counts, statuses,
 * timings, event types and endpoint names. No payloads, headers, URLs, secrets or error text.
 * Each query is scoped to an explicit source id list, never to a user.
 */

const iso = z.date().transform((d) => d.toISOString());
const count = z.number().int();

const PUBLIC_WINDOWS = {
  '1h': { span: '1 hour', bucket: '1 minute', bucketSeconds: 60 },
  '6h': { span: '6 hours', bucket: '5 minutes', bucketSeconds: 300 },
  '24h': { span: '24 hours', bucket: '15 minutes', bucketSeconds: 900 },
  '7d': { span: '7 days', bucket: '1 hour', bucketSeconds: 3600 },
} as const;
export type PublicWindow = keyof typeof PUBLIC_WINDOWS;

const overviewRow = z.object({
  deliveries: z.record(z.string(), count),
  total: count,
  last24h: count,
  p50: z.number().nullable(),
  p95: z.number().nullable(),
});

export async function publicOverview(db: Queryable, sourceIds: readonly string[]) {
  const [sources, stats] = await Promise.all([
    select(
      db,
      z.object({ name: z.string() }),
      `SELECT name FROM sources WHERE id = ANY($1::uuid[]) AND archived_at IS NULL ORDER BY name`,
      [sourceIds],
    ),
    select(
      db,
      overviewRow,
      `SELECT
         (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb) FROM (
            SELECT d.status, count(*)::int AS n
              FROM deliveries d JOIN events e ON e.id = d.event_id
             WHERE e.source_id = ANY($1::uuid[]) GROUP BY d.status) s) AS deliveries,
         (SELECT count(*)::int FROM events WHERE source_id = ANY($1::uuid[])) AS total,
         (SELECT count(*)::int FROM events
           WHERE source_id = ANY($1::uuid[]) AND received_at >= now() - interval '24 hours') AS "last24h",
         l.p50, l.p95
       FROM (
         SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY a.duration_ms) AS p50,
                percentile_cont(0.95) WITHIN GROUP (ORDER BY a.duration_ms) AS p95
           FROM delivery_attempts a
           JOIN deliveries d ON d.id = a.delivery_id
           JOIN events e ON e.id = d.event_id
          WHERE e.source_id = ANY($1::uuid[])
            AND a.request_started_at >= now() - interval '24 hours'
            AND a.response_status BETWEEN 200 AND 299 AND a.duration_ms IS NOT NULL) l`,
      [sourceIds],
    ),
  ]);
  const s = stats[0];
  return {
    sources,
    deliveries: s?.deliveries ?? {},
    events: { total: s?.total ?? 0, last24h: s?.last24h ?? 0 },
    latencyMs:
      s?.p50 == null || s.p95 == null ? null : { p50: Math.round(s.p50), p95: Math.round(s.p95) },
  };
}

export async function publicTimeseries(
  db: Queryable,
  sourceIds: readonly string[],
  window: PublicWindow,
) {
  const w = PUBLIC_WINDOWS[window];
  const points = await select(
    db,
    z.object({ t: iso, events: count, ok: count, failed: count }),
    `WITH b AS (
       SELECT generate_series(date_bin($3::interval, now() - $2::interval, timestamptz 'epoch'),
                              date_bin($3::interval, now(), timestamptz 'epoch'), $3::interval) AS t
     ), ev AS (
       SELECT date_bin($3::interval, e.received_at, timestamptz 'epoch') AS t, count(*)::int AS n
         FROM events e
        WHERE e.source_id = ANY($1::uuid[]) AND e.received_at >= now() - $2::interval
        GROUP BY 1
     ), att AS (
       SELECT date_bin($3::interval, a.request_started_at, timestamptz 'epoch') AS t,
              (count(*) FILTER (WHERE a.response_status BETWEEN 200 AND 299))::int AS ok,
              (count(*) FILTER (WHERE a.response_status IS NULL
                                   OR a.response_status NOT BETWEEN 200 AND 299))::int AS failed
         FROM delivery_attempts a
         JOIN deliveries d ON d.id = a.delivery_id
         JOIN events e ON e.id = d.event_id
        WHERE e.source_id = ANY($1::uuid[]) AND a.request_started_at >= now() - $2::interval
        GROUP BY 1
     )
     SELECT b.t, coalesce(ev.n, 0) AS events, coalesce(att.ok, 0) AS ok, coalesce(att.failed, 0) AS failed
       FROM b LEFT JOIN ev USING (t) LEFT JOIN att USING (t)
      ORDER BY b.t`,
    [sourceIds, w.span, w.bucket],
  );
  return { bucketSeconds: w.bucketSeconds, points };
}

export const publicEventSchema = z.object({
  id: z.string(),
  eventType: z.string().nullable(),
  receivedAt: iso,
  deliveries: z.array(
    z.object({
      endpoint: z.string(),
      status: z.string(),
      attemptCount: count,
      attemptLimit: count,
    }),
  ),
});

/** Event types come from the sender, so they are cut to 64 characters before they are shown. */
export const publicRecentEvents = (db: Queryable, sourceIds: readonly string[], limit: number) =>
  select(
    db,
    publicEventSchema,
    `SELECT e.id, left(e.event_type, 64) AS "eventType", e.received_at AS "receivedAt",
            coalesce(json_agg(json_build_object(
              'endpoint', ep.name, 'status', d.status,
              'attemptCount', d.attempt_count, 'attemptLimit', d.attempt_limit)
              ORDER BY ep.name) FILTER (WHERE d.id IS NOT NULL), '[]'::json) AS deliveries
       FROM (SELECT id, event_type, received_at FROM events
              WHERE source_id = ANY($1::uuid[])
              ORDER BY received_at DESC, id DESC LIMIT $2) e
       LEFT JOIN deliveries d ON d.event_id = e.id
       LEFT JOIN endpoints ep ON ep.id = d.endpoint_id
      GROUP BY e.id, e.event_type, e.received_at
      ORDER BY e.received_at DESC, e.id DESC`,
    [sourceIds, limit],
  );

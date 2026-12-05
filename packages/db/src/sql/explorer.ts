import { z } from 'zod';
import { eventSchema } from './inspection';
import { page } from './page';
import { select, type Queryable } from './query';

/** What became of an event, taken over all of its deliveries; the worst outcome wins. */
export const EVENT_RESULTS = [
  'delivered',
  'recovered',
  'pending',
  'failed',
  'cancelled',
  'none',
] as const;
export type EventResult = (typeof EVENT_RESULTS)[number];

export interface EventFilter {
  readonly sourceId?: string | undefined;
  readonly sourceIds?: readonly string[] | undefined;
  readonly types?: readonly string[] | undefined;
  readonly results?: readonly EventResult[] | undefined;
  /** Inclusive. */
  readonly from?: string | undefined;
  /** Exclusive. */
  readonly to?: string | undefined;
}

const iso = z.date().transform((d) => d.toISOString());

export const eventRowSchema = eventSchema.extend({
  result: z.enum(EVENT_RESULTS),
  deliveryCount: z.number().int(),
  attempts: z.number().int(),
  nextAttemptAt: iso.nullable(),
});

/**
 * One row per event with the outcome of its deliveries: failed beats pending beats cancelled, and
 * a delivery that needed more than one attempt makes the event "recovered". An aggregate without
 * GROUP BY always yields a row, so an event with no deliveries is "none".
 */
const RESULT_JOIN = `JOIN LATERAL (
  SELECT count(*)::int AS delivery_count,
         COALESCE(max(d.attempt_count), 0)::int AS attempts,
         min(d.next_attempt_at) FILTER (WHERE d.status = 'pending') AS next_attempt_at,
         CASE
           WHEN count(*) = 0 THEN 'none'
           WHEN bool_or(d.status = 'failed') THEN 'failed'
           WHEN bool_or(d.status IN ('pending', 'processing')) THEN 'pending'
           WHEN bool_or(d.status = 'cancelled') THEN 'cancelled'
           WHEN max(d.attempt_count) > 1 THEN 'recovered'
           ELSE 'delivered'
         END AS result
    FROM deliveries d WHERE d.event_id = e.id
) r ON true`;

type Facet = 'types' | 'sources' | 'results';

/** The user's own events, narrowed by the filter; `skip` leaves one facet's own choice out. */
function where(userId: string, f: EventFilter, skip?: Facet): { sql: string; params: unknown[] } {
  const params: unknown[] = [userId];
  const parts = ['e.source_id IN (SELECT id FROM sources WHERE user_id = $1)'];
  const add = (clause: (placeholder: string) => string, value: unknown) => {
    params.push(value);
    parts.push(clause(`$${String(params.length)}`));
  };
  if (skip !== 'sources') {
    if (f.sourceId !== undefined) add((p) => `e.source_id = ${p}::uuid`, f.sourceId);
    if (f.sourceIds?.length) add((p) => `e.source_id = ANY(${p}::uuid[])`, f.sourceIds);
  }
  if (skip !== 'types' && f.types?.length) add((p) => `e.event_type = ANY(${p}::text[])`, f.types);
  if (skip !== 'results' && f.results?.length)
    add((p) => `r.result = ANY(${p}::text[])`, f.results);
  if (f.from !== undefined) add((p) => `e.received_at >= ${p}::timestamptz`, f.from);
  if (f.to !== undefined) add((p) => `e.received_at < ${p}::timestamptz`, f.to);
  return { sql: parts.join(' AND '), params };
}

const ROW_COLS = `e.id, e.source_id AS "sourceId", e.event_type AS "eventType",
  e.external_event_id AS "externalEventId", e.content_type AS "contentType",
  e.received_at AS "receivedAt", r.result, r.delivery_count AS "deliveryCount",
  r.attempts, r.next_attempt_at AS "nextAttemptAt"`;

export function listEvents(
  db: Queryable,
  userId: string,
  limit: number,
  filter: EventFilter,
  cursor?: string,
) {
  const w = where(userId, filter);
  return page(
    db,
    eventRowSchema,
    ROW_COLS,
    `events e ${RESULT_JOIN}`,
    'received_at',
    w.sql,
    w.params,
    limit,
    cursor,
    'receivedAt',
  );
}

const count = z.number().int();
export const histogramBucketSchema = z.object({
  t: iso,
  total: count,
  delivered: count,
  recovered: count,
  pending: count,
  failed: count,
  cancelled: count,
  none: count,
});
export type HistogramBucket = z.infer<typeof histogramBucketSchema>;

/**
 * Events per bucket, split by result, for every bucket of the window (empty ones as zeros, so a
 * chart has no gaps). Buckets start at `from` and are `bucketSeconds` wide.
 */
export async function eventHistogram(
  db: Queryable,
  userId: string,
  filter: EventFilter,
  window: { from: string; to: string; bucketSeconds: number },
): Promise<{ buckets: HistogramBucket[] }> {
  const w = where(userId, { ...filter, from: window.from, to: window.to });
  const n = (v: unknown) => `$${String(w.params.push(v))}`;
  const from = n(window.from);
  const step = n(window.bucketSeconds);
  const total = n(
    Math.ceil((Date.parse(window.to) - Date.parse(window.from)) / (window.bucketSeconds * 1000)),
  );
  const sum = (result: string) =>
    `COALESCE(sum(c.n) FILTER (WHERE c.result = '${result}'), 0)::int AS ${result}`;
  const buckets = await select(
    db,
    histogramBucketSchema,
    `WITH series AS (
       SELECT g.k, ${from}::timestamptz + (g.k * ${step}::int) * interval '1 second' AS t
         FROM generate_series(0, ${total}::int - 1) AS g(k)
     ), counts AS (
       SELECT floor(extract(epoch FROM (e.received_at - ${from}::timestamptz)) / ${step}::int)::int AS k,
              r.result, count(*)::int AS n
         FROM events e ${RESULT_JOIN}
        WHERE ${w.sql}
        GROUP BY 1, 2
     )
     SELECT s.t, COALESCE(sum(c.n), 0)::int AS total,
            ${EVENT_RESULTS.map(sum).join(', ')}
       FROM series s LEFT JOIN counts c ON c.k = s.k
      GROUP BY s.k, s.t ORDER BY s.k`,
    w.params,
  );
  return { buckets };
}

export const facetSchema = z.object({ value: z.string(), count });
export const resultFacetSchema = z.object({ value: z.enum(EVENT_RESULTS), count });
const TOP = 20;

/**
 * Counts per type, source and result for the filtered events. Each facet leaves out its own
 * choice, so ticking one value still shows what the others would add.
 */
export async function eventFacets(
  db: Queryable,
  userId: string,
  filter: EventFilter,
  window: { from: string; to: string },
) {
  const f: EventFilter = { ...filter, from: window.from, to: window.to };
  const facet = <S extends z.ZodType>(skip: Facet, schema: S, column: string, extra = '') => {
    const w = where(userId, f, skip);
    return select(
      db,
      schema,
      `SELECT ${column} AS value, count(*)::int AS count
         FROM events e ${RESULT_JOIN}
        WHERE ${w.sql}${extra}
        GROUP BY 1 ORDER BY count DESC, value LIMIT ${String(TOP)}`,
      w.params,
    );
  };
  const [types, sources, results] = await Promise.all([
    facet('types', facetSchema, 'e.event_type', ' AND e.event_type IS NOT NULL'),
    facet('sources', facetSchema, 'e.source_id::text'),
    facet('results', resultFacetSchema, 'r.result'),
  ]);
  return { types, sources, results };
}

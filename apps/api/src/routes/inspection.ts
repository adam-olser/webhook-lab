import {
  AppError,
  deliveryIdSchema,
  pickBucketSeconds,
  type Config,
  type Queue,
} from '@webhook-lab/core';
import {
  attemptSchema,
  deliverySchema,
  deliveryStats,
  EVENT_RESULTS,
  eventDetailSchema,
  eventFacets,
  eventHistogram,
  eventRowSchema,
  facetSchema,
  getDelivery,
  getEvent,
  histogramBucketSchema,
  listAttempts,
  listDeliveries,
  listEvents,
  insertOutbox,
  markOutboxPublished,
  replayDelivery,
  resultFacetSchema,
  withTx,
} from '@webhook-lab/db';
import type pg from 'pg';
import { z } from 'zod';
import { defineRoute, type Route } from '../route';
import { csv, id, pageOf, pageQuery } from './common';

const DAY_MS = 86_400_000;
const MAX_RANGE_MS = 31 * DAY_MS;

/** The filters shared by the event list, its histogram and its facets. */
const eventFilter = z.object({
  sourceId: z.uuid().optional(),
  sourceIds: csv
    .pipe(z.array(z.uuid()).max(20))
    .optional()
    .describe('source ids, repeated or comma separated'),
  types: csv
    .pipe(z.array(z.string().max(100)).max(20))
    .optional()
    .describe('event types, repeated or comma separated'),
  results: csv
    .pipe(z.array(z.enum(EVENT_RESULTS)).max(20))
    .optional()
    .describe('results, repeated or comma separated'),
  from: z.iso.datetime().optional().describe('UTC, inclusive'),
  to: z.iso.datetime().optional().describe('UTC, exclusive'),
});

/**
 * The time window of a chart: the last 24 hours unless told otherwise, ending on a bucket
 * boundary so the bars sit on round times. A range of nothing, or over a month, is refused.
 */
function chartWindow(q: { from?: string | undefined; to?: string | undefined }, nowMs: number) {
  const step = (rangeMs: number) => pickBucketSeconds(rangeMs / 1000) * 1000;
  let from = q.from === undefined ? undefined : Date.parse(q.from);
  let to = q.to === undefined ? undefined : Date.parse(q.to);
  if (to === undefined) {
    const s = step(from === undefined ? DAY_MS : nowMs - from);
    to = Math.ceil(nowMs / s) * s;
  }
  from ??= to - DAY_MS;
  const range = to - from;
  if (range <= 0 || range > MAX_RANGE_MS)
    throw new AppError('VALIDATION_ERROR', [
      { path: 'from', message: 'the range must be longer than nothing and at most 31 days' },
    ]);
  return {
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    bucketSeconds: pickBucketSeconds(range / 1000),
  };
}

export interface InspectionDeps {
  readonly pool: pg.Pool;
  readonly queue: Queue;
  readonly config: Pick<Config, 'DELIVERY_MAX_ATTEMPTS'>;
  readonly clock: () => number;
}

export function inspectionRoutes(d: InspectionDeps): Route[] {
  const { pool } = d;
  const found = <T>(row: T | undefined): T => {
    if (row === undefined) throw new AppError('NOT_FOUND');
    return row;
  };
  return [
    defineRoute({
      method: 'GET',
      path: '/events',
      summary: 'List events, with what became of each, filtered',
      query: pageQuery.extend(eventFilter.shape),
      response: pageOf(eventRowSchema),
      handler: ({ query, userId }) => listEvents(pool, userId, query.limit, query, query.cursor),
    }),
    defineRoute({
      method: 'GET',
      path: '/events/histogram',
      summary: 'Events per time bucket, split by result',
      query: eventFilter,
      response: z.object({
        from: z.string(),
        to: z.string(),
        bucketSeconds: z.number().int(),
        buckets: z.array(histogramBucketSchema),
      }),
      handler: async ({ query, userId }) => {
        const w = chartWindow(query, d.clock());
        return { ...w, ...(await eventHistogram(pool, userId, query, w)) };
      },
    }),
    defineRoute({
      method: 'GET',
      path: '/events/facets',
      summary: 'Event counts per type, source and result for the filter',
      query: eventFilter,
      response: z.object({
        types: z.array(facetSchema),
        sources: z.array(facetSchema),
        results: z.array(resultFacetSchema),
      }),
      handler: ({ query, userId }) =>
        eventFacets(pool, userId, query, chartWindow(query, d.clock())),
    }),
    defineRoute({
      method: 'GET',
      path: '/events/:id',
      summary: 'Get an event',
      params: id,
      response: eventDetailSchema,
      handler: async ({ params, userId }) => found(await getEvent(pool, userId, params.id)),
    }),
    defineRoute({
      method: 'GET',
      path: '/events/:id/deliveries',
      summary: 'Deliveries of an event',
      params: id,
      query: pageQuery,
      response: pageOf(deliverySchema),
      handler: ({ params, query, userId }) =>
        listDeliveries(pool, userId, query.limit, { cursor: query.cursor, eventId: params.id }),
    }),
    defineRoute({
      method: 'GET',
      path: '/deliveries',
      summary: 'List deliveries',
      query: pageQuery.extend({
        status: z.enum(['pending', 'processing', 'succeeded', 'failed', 'cancelled']).optional(),
        endpointId: z.uuid().optional(),
        from: z.iso.datetime().optional().describe('UTC, inclusive: created at or after'),
        to: z.iso.datetime().optional().describe('UTC, exclusive: created before'),
      }),
      response: pageOf(deliverySchema),
      handler: ({ query, userId }) =>
        listDeliveries(pool, userId, query.limit, {
          cursor: query.cursor,
          status: query.status,
          endpointId: query.endpointId,
          from: query.from,
          to: query.to,
        }),
    }),
    defineRoute({
      method: 'GET',
      path: '/deliveries/:id',
      summary: 'Get a delivery',
      params: id,
      response: deliverySchema,
      handler: async ({ params, userId }) => found(await getDelivery(pool, userId, params.id)),
    }),
    defineRoute({
      method: 'GET',
      path: '/deliveries/:id/attempts',
      summary: 'Attempts of a delivery',
      params: id,
      response: z.object({ items: z.array(attemptSchema) }),
      handler: async ({ params, userId }) => {
        found(await getDelivery(pool, userId, params.id));
        return { items: await listAttempts(pool, params.id) };
      },
    }),
    defineRoute({
      method: 'POST',
      path: '/deliveries/:id/replay',
      summary: 'Replay a finished delivery',
      params: z.object({ id: deliveryIdSchema }),
      status: 202,
      response: deliverySchema,
      handler: async ({ params, userId, req }) => {
        found(await getDelivery(pool, userId, params.id));
        // State change and announcement commit together (outbox); enqueueing is the fast path.
        const replayed = await withTx(pool, async (tx) => {
          const ok = await replayDelivery(tx, params.id, d.config.DELIVERY_MAX_ATTEMPTS);
          if (ok) await insertOutbox(tx, [params.id]);
          return ok;
        });
        if (!replayed) throw new AppError('DELIVERY_NOT_REPLAYABLE');
        try {
          await d.queue.enqueue(params.id);
          await markOutboxPublished(pool, [params.id]);
        } catch (e: unknown) {
          req.log.error(
            { err: e, deliveryId: params.id },
            'replay enqueue failed, left to the outbox',
          );
        }
        return found(await getDelivery(pool, userId, params.id));
      },
    }),
    defineRoute({
      method: 'GET',
      path: '/stats',
      summary: 'Delivery counts by status',
      response: z.object({ deliveries: z.record(z.string(), z.number()) }),
      handler: async ({ userId }) => ({ deliveries: await deliveryStats(pool, userId) }),
    }),
  ];
}

import { AppError, deliveryIdSchema, type Config, type Queue } from '@webhook-lab/core';
import {
  attemptSchema,
  deliverySchema,
  deliveryStats,
  eventDetailSchema,
  eventSchema,
  getDelivery,
  getEvent,
  listAttempts,
  listDeliveries,
  listEvents,
  insertOutbox,
  markOutboxPublished,
  replayDelivery,
  withTx,
} from '@webhook-lab/db';
import type pg from 'pg';
import { z } from 'zod';
import { defineRoute, type Route } from '../route';
import { id, pageOf, pageQuery } from './common';

export interface InspectionDeps {
  readonly pool: pg.Pool;
  readonly queue: Queue;
  readonly config: Pick<Config, 'DELIVERY_MAX_ATTEMPTS'>;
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
      summary: 'List events',
      query: pageQuery.extend({ sourceId: z.uuid().optional() }),
      response: pageOf(eventSchema),
      handler: ({ query, userId }) =>
        listEvents(pool, userId, query.limit, query.cursor, query.sourceId),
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
      }),
      response: pageOf(deliverySchema),
      handler: ({ query, userId }) =>
        listDeliveries(pool, userId, query.limit, {
          cursor: query.cursor,
          status: query.status,
          endpointId: query.endpointId,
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

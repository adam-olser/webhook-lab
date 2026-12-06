import { AppError, sourceIdSchema, type Config, type Queue } from '@webhook-lab/core';
import { dailyEventsAllowed, getSource, ingestEvent, withTx } from '@webhook-lab/db';
import type pg from 'pg';
import { z } from 'zod';
import { publishDeliveries } from '../publish';
import { defineRoute, type Route } from '../route';

/** The type a test event carries; a subscription with no filter, or with this one, receives it. */
const TEST_EVENT_TYPE = 'webhook-lab.test';

/**
 * Sends one fixed test event through a source, by the same steps an ingested event takes: stored
 * with its deliveries and outbox rows in one transaction, then enqueued. The owner is asking, so no
 * signature is needed even for a signed source. The payload is fixed, never taken from the caller.
 */
export function testEventRoutes(d: {
  readonly pool: pg.Pool;
  readonly queue: Queue;
  readonly config: Pick<Config, 'DELIVERY_MAX_ATTEMPTS' | 'LIMIT_EVENTS_PER_DAY'>;
  readonly clock: () => number;
}): Route[] {
  return [
    defineRoute({
      method: 'POST',
      path: '/sources/:sourceId/test-event',
      summary: 'Send a test event through a source',
      params: z.object({ sourceId: sourceIdSchema }),
      status: 202,
      response: z.object({ eventId: z.string(), deliveries: z.number().int() }),
      handler: async ({ params, userId, req }) => {
        if ((await getSource(d.pool, userId, params.sourceId)) === undefined)
          throw new AppError('NOT_FOUND');
        if (!(await dailyEventsAllowed(d.pool, params.sourceId, d.config.LIMIT_EVENTS_PER_DAY)))
          throw new AppError('DAILY_LIMIT_REACHED', { max: d.config.LIMIT_EVENTS_PER_DAY });
        const payload = {
          type: TEST_EVENT_TYPE,
          message: 'A test event sent from the dashboard',
          sentAt: new Date(d.clock()).toISOString(),
        };
        const result = await withTx(d.pool, (tx) =>
          ingestEvent(tx, {
            sourceId: params.sourceId,
            externalEventId: undefined, // never a duplicate
            rawBody: Buffer.from(JSON.stringify(payload)),
            contentType: 'application/json',
            payload,
            eventType: TEST_EVENT_TYPE,
            headers: { 'content-type': 'application/json' },
            requestId: req.id,
            attemptLimit: d.config.DELIVERY_MAX_ATTEMPTS,
          }),
        );
        if (result.kind === 'duplicate') return { eventId: result.eventId, deliveries: 0 };
        await publishDeliveries({ pool: d.pool, queue: d.queue, log: req.log }, result.deliveryIds);
        return { eventId: result.eventId, deliveries: result.deliveryIds.length };
      },
    }),
  ];
}

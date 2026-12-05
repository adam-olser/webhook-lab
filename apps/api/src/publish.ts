import type { DeliveryId, Queue } from '@webhook-lab/core';
import { markOutboxPublished } from '@webhook-lab/db';
import type pg from 'pg';

/**
 * After the commit: the fast path. A failed enqueue is logged and left to the outbox dispatcher
 * and the sweeper, which recover it. Shared by everything that stores an event with deliveries.
 */
export async function publishDeliveries(
  d: {
    readonly pool: pg.Pool;
    readonly queue: Queue;
    readonly log: { error: (fields: object, message: string) => void };
  },
  ids: readonly DeliveryId[],
): Promise<void> {
  const published: DeliveryId[] = [];
  for (const id of ids) {
    try {
      await d.queue.enqueue(id);
      published.push(id);
    } catch (e: unknown) {
      d.log.error({ err: e, deliveryId: id }, 'enqueue failed after commit');
    }
  }
  await markOutboxPublished(d.pool, published).catch(() => undefined); // a miss only duplicates a job
}

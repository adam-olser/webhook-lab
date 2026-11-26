import { deliveryIdSchema, type DeliveryId } from '@webhook-lab/core';
import type pg from 'pg';
import { z } from 'zod';
import { select, type Queryable } from './query';
import { withTx } from '../tx';

/** Rows are written in the same transaction as the state change they announce (ADR 9). */
export async function insertOutbox(
  db: Queryable,
  deliveryIds: readonly DeliveryId[],
): Promise<void> {
  if (deliveryIds.length === 0) return;
  await db.query(
    `INSERT INTO outbox_messages (message_type, payload)
     SELECT 'enqueue_delivery', jsonb_build_object('deliveryId', d) FROM unnest($1::uuid[]) AS d`,
    [deliveryIds],
  );
}

/** Best effort after a successful direct enqueue; a miss only causes a harmless duplicate job. */
export async function markOutboxPublished(
  db: Queryable,
  deliveryIds: readonly DeliveryId[],
): Promise<void> {
  if (deliveryIds.length === 0) return;
  await db.query(
    `UPDATE outbox_messages SET published_at = now()
     WHERE published_at IS NULL AND message_type = 'enqueue_delivery'
       AND payload->>'deliveryId' = ANY($1::text[])`,
    [deliveryIds],
  );
}

const pending = z.object({
  id: z.string(),
  delivery_id: deliveryIdSchema,
  delay_ms: z.coerce.number(),
});

/**
 * Publishes unpublished messages. FOR UPDATE SKIP LOCKED is right here (unlike in the sweeper):
 * the transaction spans the enqueue, so concurrent dispatchers take disjoint batches. A crash
 * between enqueue and commit re-publishes later; the claim makes that harmless.
 */
export async function dispatchOutbox(
  pool: pg.Pool,
  enqueue: (deliveryId: DeliveryId, delayMs: number) => Promise<void>,
  batch = 100,
): Promise<number> {
  return withTx(pool, async (tx) => {
    const rows = await select(
      tx,
      pending,
      `SELECT o.id, o.payload->>'deliveryId' AS delivery_id,
              GREATEST(0, COALESCE(EXTRACT(EPOCH FROM (d.next_attempt_at - now())) * 1000, 0))::bigint AS delay_ms
         FROM outbox_messages o
         LEFT JOIN deliveries d ON d.id = (o.payload->>'deliveryId')::uuid
        WHERE o.published_at IS NULL
        ORDER BY o.created_at LIMIT $1
          FOR UPDATE OF o SKIP LOCKED`,
      [batch],
    );
    for (const r of rows) await enqueue(r.delivery_id, r.delay_ms);
    if (rows.length > 0) {
      await tx.query(`UPDATE outbox_messages SET published_at = now() WHERE id = ANY($1::uuid[])`, [
        rows.map((r) => r.id),
      ]);
    }
    return rows.length;
  });
}

import { deliveryIdSchema, eventIdSchema } from '@webhook-lab/core';
import { z } from 'zod';
import { select, type Queryable } from './query';

const work = z.object({
  delivery_id: deliveryIdSchema,
  event_id: eventIdSchema,
  raw_body: z.instanceof(Buffer),
  content_type: z.string().nullable(),
  target_url: z.string(),
  signing_secret_encrypted: z.string(),
  previous_signing_secret_encrypted: z.string().nullable(),
  previous_valid: z.boolean(),
  is_active: z.boolean(),
  archived_at: z.date().nullable(),
});

export type DeliveryWork = z.infer<typeof work>;

/** Everything the worker needs to send one delivery. */
export async function loadDeliveryWork(
  db: Queryable,
  deliveryId: string,
): Promise<DeliveryWork | undefined> {
  const [row] = await select(
    db,
    work,
    `SELECT d.id AS delivery_id, d.event_id, ev.raw_body, ev.content_type,
            en.target_url, en.signing_secret_encrypted, en.previous_signing_secret_encrypted,
            COALESCE(en.previous_secret_expires_at > now(), false) AS previous_valid,
            en.is_active, en.archived_at
       FROM deliveries d
       JOIN events ev ON ev.id = d.event_id
       JOIN endpoints en ON en.id = d.endpoint_id
      WHERE d.id = $1`,
    [deliveryId],
  );
  return row;
}

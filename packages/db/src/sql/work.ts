import { z } from 'zod';
import { select, type Queryable } from './query';

const work = z.object({
  delivery_id: z.string(),
  event_id: z.string(),
  raw_body: z.instanceof(Buffer),
  content_type: z.string().nullable(),
  target_url: z.string(),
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
            en.target_url, en.is_active, en.archived_at
       FROM deliveries d
       JOIN events ev ON ev.id = d.event_id
       JOIN endpoints en ON en.id = d.endpoint_id
      WHERE d.id = $1`,
    [deliveryId],
  );
  return row;
}

import { z } from 'zod';
import { select, type Queryable } from './query';

/**
 * Deletes an account and everything under it, in foreign-key order, in the caller's transaction.
 * The operator account (`unlimited`) is refused: it is the one that runs the service. Anything
 * still queued for a deleted delivery finds no delivery and is dropped by the worker.
 */
export async function deleteAccount(
  tx: Queryable,
  userId: string,
): Promise<'deleted' | 'protected' | 'missing'> {
  const [user] = await select(
    tx,
    z.object({ unlimited: z.boolean() }),
    `SELECT unlimited FROM users WHERE id = $1 FOR UPDATE`,
    [userId],
  );
  if (user === undefined) return 'missing';
  if (user.unlimited) return 'protected';

  const mine = `SELECT d.id FROM deliveries d
      WHERE d.event_id IN (SELECT e.id FROM events e JOIN sources s ON s.id = e.source_id WHERE s.user_id = $1)
         OR d.endpoint_id IN (SELECT id FROM endpoints WHERE user_id = $1)`;
  const steps = [
    `DELETE FROM outbox_messages WHERE (payload->>'deliveryId')::uuid IN (${mine})`,
    `DELETE FROM delivery_attempts WHERE delivery_id IN (${mine})`,
    `DELETE FROM deliveries WHERE id IN (${mine})`,
    `DELETE FROM events WHERE source_id IN (SELECT id FROM sources WHERE user_id = $1)`,
    `DELETE FROM subscriptions WHERE source_id IN (SELECT id FROM sources WHERE user_id = $1)
        OR endpoint_id IN (SELECT id FROM endpoints WHERE user_id = $1)`,
    `DELETE FROM sources WHERE user_id = $1`,
    `DELETE FROM endpoints WHERE user_id = $1`,
    `DELETE FROM api_keys WHERE user_id = $1`,
    `DELETE FROM sessions WHERE user_id = $1`,
    `DELETE FROM device_codes WHERE user_id = $1`,
    `DELETE FROM user_identities WHERE user_id = $1`,
    `DELETE FROM users WHERE id = $1`,
  ];
  for (const sql of steps) await tx.query(sql, [userId]);
  return 'deleted';
}

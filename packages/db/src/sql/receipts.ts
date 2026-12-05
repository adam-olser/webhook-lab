import { z } from 'zod';
import { select, type Queryable } from './query';

const row = z.object({
  attempt_count: z.number().int(),
  signing_secret_encrypted: z.string(),
  previous_signing_secret_encrypted: z.string().nullable(),
  previous_valid: z.boolean(),
});

/**
 * What the built-in demo receiver needs to check one delivery: the secrets its endpoint signs with
 * (the previous one only inside its grace period) and the attempt now being made. The worker has
 * claimed the delivery before it sends, so `attempt_count` is that attempt. No payload, no URL.
 */
export async function findReceiptContext(
  db: Queryable,
  deliveryId: string,
): Promise<{ attempt: number; secrets: string[] } | undefined> {
  const [r] = await select(
    db,
    row,
    `SELECT d.attempt_count, en.signing_secret_encrypted, en.previous_signing_secret_encrypted,
            COALESCE(en.previous_secret_expires_at > now(), false) AS previous_valid
       FROM deliveries d
       JOIN endpoints en ON en.id = d.endpoint_id
      WHERE d.id = $1`,
    [deliveryId],
  );
  if (!r) return undefined;
  const secrets = [r.signing_secret_encrypted];
  if (r.previous_valid && r.previous_signing_secret_encrypted !== null)
    secrets.push(r.previous_signing_secret_encrypted);
  return { attempt: r.attempt_count, secrets };
}

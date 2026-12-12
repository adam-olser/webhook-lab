import { z } from 'zod';
import { select, type Queryable } from './query';

const row = z.object({ id: z.string(), name: z.string(), reason: z.enum(['disabled', 'failing']) });
export type Attention = z.infer<typeof row>;

/**
 * Endpoints that need a look: turned off by the service (not by the owner), or active and failing,
 * meaning at least three deliveries made in the last day have failed for good and none has succeeded.
 * The failure count stops at three, and the day's deliveries come from the endpoint's own index.
 */
export function endpointsNeedingAttention(db: Queryable, userId: string): Promise<Attention[]> {
  return select(
    db,
    row,
    `SELECT e.id, e.name, 'disabled' AS reason
       FROM endpoints e
      WHERE e.user_id = $1 AND e.archived_at IS NULL
        AND NOT e.is_active AND e.disabled_reason IS DISTINCT FROM 'manual'
     UNION ALL
     SELECT e.id, e.name, 'failing'
       FROM endpoints e
      WHERE e.user_id = $1 AND e.archived_at IS NULL AND e.is_active
        AND (SELECT count(*) FROM (
               SELECT 1 FROM deliveries d
                WHERE d.endpoint_id = e.id AND d.status = 'failed'
                  AND d.created_at > now() - interval '24 hours'
                LIMIT 3) f) = 3
        AND NOT EXISTS (
               SELECT 1 FROM deliveries d
                WHERE d.endpoint_id = e.id AND d.status = 'succeeded'
                  AND d.created_at > now() - interval '24 hours')
      ORDER BY 2`,
    [userId],
  );
}

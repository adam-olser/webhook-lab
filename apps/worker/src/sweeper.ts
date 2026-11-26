import { randomUUID } from 'node:crypto';
import type { Queue } from '@webhook-lab/core';
import { dueDeliveryIds } from '@webhook-lab/db';
import type pg from 'pg';

/**
 * Re-enqueues due or lease-expired deliveries. Job ids are unique so a stale job in BullMQ's
 * failed set can never block a re-enqueue; the claim decides who runs (ADR 8).
 */
export async function sweepOnce(
  deps: { pool: pg.Pool; queue: Queue },
  batch = 100,
): Promise<number> {
  const ids = await dueDeliveryIds(deps.pool, batch);
  for (const id of ids) await deps.queue.enqueue(id, { jobId: `sweep-${id}-${randomUUID()}` });
  return ids.length;
}

export function startSweeper(
  deps: { pool: pg.Pool; queue: Queue },
  log: (msg: string, fields?: Record<string, unknown>) => void,
  intervalMs = 30_000,
): () => void {
  const timer = setInterval(() => {
    sweepOnce(deps).catch((e: unknown) => {
      log('sweep failed', { err: e instanceof Error ? e.message : String(e) });
    });
  }, intervalMs);
  return () => {
    clearInterval(timer);
  };
}

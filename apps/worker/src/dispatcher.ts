import type { Queue } from '@webhook-lab/core';
import { dispatchOutbox } from '@webhook-lab/db';
import type pg from 'pg';

export const dispatchOnce = (deps: { pool: pg.Pool; queue: Queue }, batch = 100): Promise<number> =>
  dispatchOutbox(
    deps.pool,
    (id, delayMs) => deps.queue.enqueue(id, delayMs > 0 ? { delayMs } : {}),
    batch,
  );

export function startDispatcher(
  deps: { pool: pg.Pool; queue: Queue },
  log: (msg: string, fields?: Record<string, unknown>) => void,
  intervalMs = 1000,
): () => void {
  const timer = setInterval(() => {
    dispatchOnce(deps).catch((e: unknown) => {
      log('outbox dispatch failed', { err: e instanceof Error ? e.message : String(e) });
    });
  }, intervalMs);
  return () => {
    clearInterval(timer);
  };
}

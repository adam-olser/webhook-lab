import { purgeOldEvents } from '@webhook-lab/db';
import type pg from 'pg';

/** Daily; the only place history is hard-deleted. */
export function startRetention(
  pool: pg.Pool,
  days: number,
  log: (msg: string, fields?: Record<string, unknown>) => void,
  intervalMs = 24 * 60 * 60 * 1000,
): () => void {
  const run = (): void => {
    purgeOldEvents(pool, days).then(
      (n) => {
        log('retention purge', { removedEvents: n });
      },
      (e: unknown) => {
        log('retention failed', { err: e instanceof Error ? e.message : String(e) });
      },
    );
  };
  const timer = setInterval(run, intervalMs);
  return () => {
    clearInterval(timer);
  };
}

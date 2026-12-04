import { SESSION } from '@webhook-lab/core';
import { deleteStaleSessions, purgeOldEvents, type Queryable } from '@webhook-lab/db';

/** Daily; the only place history is hard-deleted. Stale sessions go with it. */
export function startRetention(
  pool: Queryable,
  days: number,
  log: (msg: string, fields?: Record<string, unknown>) => void,
  intervalMs = 24 * 60 * 60 * 1000,
  now: () => Date = () => new Date(),
): () => void {
  const run = (): void => {
    const failed = (e: unknown): void => {
      log('retention failed', { err: e instanceof Error ? e.message : String(e) });
    };
    purgeOldEvents(pool, days).then((n) => {
      log('retention purge', { removedEvents: n });
    }, failed);
    // Expired, idle for the idle limit, or revoked for more than a day. Independent of the events.
    const t = now();
    deleteStaleSessions(pool, { now: t, idleBefore: new Date(t.getTime() - SESSION.IDLE_MS) }).then(
      (n) => {
        log('retention purge', { removedSessions: n });
      },
      failed,
    );
  };
  const timer = setInterval(run, intervalMs);
  return () => {
    clearInterval(timer);
  };
}

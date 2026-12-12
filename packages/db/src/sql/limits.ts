import { z } from 'zod';
import { select, type Queryable } from './query';

/** What is counted for the limit, and which rows still count (an archived source does not). */
const COUNTED = {
  sources: `SELECT count(*) FROM sources WHERE user_id = $1 AND archived_at IS NULL`,
  endpoints: `SELECT count(*) FROM endpoints WHERE user_id = $1 AND archived_at IS NULL`,
  api_keys: `SELECT count(*) FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL`,
} as const;
export type Counted = keyof typeof COUNTED;

const answer = z.object({ ok: z.boolean() });

/**
 * Whether the account may add one more of `kind`. It takes the account's row lock first, so two
 * requests for the last place are answered one after the other and the cap holds exactly. Call it
 * in the transaction that does the insert. The operator account has no cap.
 */
export async function hasRoom(
  tx: Queryable,
  userId: string,
  kind: Counted,
  max: number,
): Promise<boolean> {
  const [account] = await select(
    tx,
    z.object({ unlimited: z.boolean() }),
    `SELECT unlimited FROM users WHERE id = $1 FOR UPDATE`,
    [userId],
  );
  if (account === undefined) return false;
  if (account.unlimited) return true;
  // A second statement, so it sees what the request before this one committed while we waited.
  const [row] = await select(tx, answer, `SELECT (${COUNTED[kind]}) < $2 AS ok`, [userId, max]);
  return row?.ok ?? false;
}

/**
 * Whether the account of this source may take one more event today: fewer than `max` in the last 24
 * hours, over all of its sources. It stops counting at `max`, so the work is bounded by the cap. It
 * does not lock, so a burst can pass the cap by the requests already in flight; the rate limiter
 * keeps that small.
 */
export async function dailyEventsAllowed(
  db: Queryable,
  sourceId: string,
  max: number,
): Promise<boolean> {
  const [row] = await select(
    db,
    answer,
    `SELECT u.unlimited OR (
              SELECT count(*) FROM (
                SELECT 1 FROM events e JOIN sources s2 ON s2.id = e.source_id
                 WHERE s2.user_id = u.id AND e.received_at > now() - interval '24 hours'
                 LIMIT $2) recent
            ) < $2 AS ok
       FROM sources s JOIN users u ON u.id = s.user_id
      WHERE s.id = $1`,
    [sourceId, max],
  );
  return row?.ok ?? false;
}

const usageRow = z.object({
  unlimited: z.boolean(),
  sources: z.coerce.number(),
  endpoints: z.coerce.number(),
  apiKeys: z.coerce.number(),
  eventsToday: z.coerce.number(),
});
export type Usage = z.infer<typeof usageRow>;

/** What the account has now, counted the same way the caps are, for the dashboard to show. */
export async function accountUsage(db: Queryable, userId: string): Promise<Usage | undefined> {
  const [row] = await select(
    db,
    usageRow,
    `SELECT u.unlimited,
            (${COUNTED.sources}) AS sources,
            (${COUNTED.endpoints}) AS endpoints,
            (${COUNTED.api_keys}) AS "apiKeys",
            (SELECT count(*) FROM events e JOIN sources s ON s.id = e.source_id
              WHERE s.user_id = u.id AND e.received_at > now() - interval '24 hours') AS "eventsToday"
       FROM users u WHERE u.id = $1`,
    [userId],
  );
  return row;
}

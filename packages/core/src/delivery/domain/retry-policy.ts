export interface RetryPolicy {
  readonly baseMs: number;
  readonly capMs: number;
  readonly retryAfterMaxMs: number;
}

/** Delay before the next attempt, given how many attempts have already been made (>= 1). */
export function nominalBackoffMs(attemptsMade: number, p: RetryPolicy): number {
  return Math.min(p.capMs, p.baseMs * 2 ** (attemptsMade - 1));
}

/** Nominal delay times a jitter factor in [0.8, 1.0]. `random` returns [0, 1). */
export function backoffMs(attemptsMade: number, p: RetryPolicy, random: () => number): number {
  return Math.floor(nominalBackoffMs(attemptsMade, p) * (0.8 + 0.2 * random()));
}

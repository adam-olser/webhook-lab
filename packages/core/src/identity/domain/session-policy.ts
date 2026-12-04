const DAY = 86_400_000;

/** Lifetimes in one place (ADR 15). Times are epoch milliseconds: the domain never reads a clock. */
export const SESSION = {
  IDLE_MS: 7 * DAY,
  ABSOLUTE_MS: 30 * DAY,
  /** last_seen is written at most this often, so a busy dashboard is not a write per request. */
  TOUCH_MS: 60_000,
  MAX_AGE_SECONDS: 30 * 86_400,
} as const;

export interface SessionTimes {
  readonly createdAt: number;
  readonly lastSeenAt: number;
  readonly expiresAt: number;
  readonly revokedAt: number | null;
}

export type SessionState = 'active' | 'expired_idle' | 'expired_absolute' | 'revoked';

/** Revoked wins, then the absolute limit, then idleness. Once not active, never active again. */
export function sessionState(row: SessionTimes, now: number): SessionState {
  if (row.revokedAt !== null) return 'revoked';
  if (now >= row.expiresAt) return 'expired_absolute';
  if (now - row.lastSeenAt >= SESSION.IDLE_MS) return 'expired_idle';
  return 'active';
}

export const shouldTouch = (lastSeenAt: number, now: number): boolean =>
  now - lastSeenAt >= SESSION.TOUCH_MS;

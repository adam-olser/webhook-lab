import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SESSION, sessionState, shouldTouch } from './session-policy';

const DAY = 86_400_000;
const live = { createdAt: 0, lastSeenAt: 0, expiresAt: 30 * DAY, revokedAt: null };

describe('SESSION', () => {
  it('is 7 days idle, 30 days absolute, a minute between touches', () => {
    expect(SESSION.IDLE_MS).toBe(7 * DAY);
    expect(SESSION.ABSOLUTE_MS).toBe(30 * DAY);
    expect(SESSION.TOUCH_MS).toBe(60_000);
    expect(SESSION.MAX_AGE_SECONDS).toBe(30 * 86_400);
  });
});

describe('sessionState', () => {
  it('is active when new and shortly after', () => {
    expect(sessionState(live, 0)).toBe('active');
    expect(sessionState(live, 3_600_000)).toBe('active');
  });

  it('goes idle at exactly 7 days since it was last seen, not a millisecond before', () => {
    expect(sessionState(live, 7 * DAY - 1)).toBe('active');
    expect(sessionState(live, 7 * DAY)).toBe('expired_idle');
  });

  it('stays active for as long as it keeps being seen', () => {
    expect(sessionState({ ...live, lastSeenAt: 20 * DAY }, 20 * DAY + 6 * DAY)).toBe('active');
  });

  it('ends at its absolute expiry however recently it was seen', () => {
    const seen = { ...live, lastSeenAt: 30 * DAY - 1000 };
    expect(sessionState(seen, 30 * DAY - 1)).toBe('active');
    expect(sessionState(seen, 30 * DAY)).toBe('expired_absolute');
  });

  it('revoked wins over everything, absolute expiry wins over idle', () => {
    expect(sessionState({ ...live, revokedAt: 5 }, 10)).toBe('revoked');
    expect(sessionState({ ...live, revokedAt: 5 }, 40 * DAY)).toBe('revoked');
    expect(sessionState(live, 40 * DAY)).toBe('expired_absolute');
  });

  it('once it is not active it never becomes active again as time passes', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 40 * DAY }),
        fc.integer({ min: 0, max: 40 * DAY }),
        fc.integer({ min: 0, max: 40 * DAY }),
        fc.option(fc.integer({ min: 0, max: 40 * DAY }), { nil: null }),
        (lastSeenAt, a, b, revokedAt) => {
          const row = { createdAt: 0, lastSeenAt, expiresAt: 30 * DAY, revokedAt };
          const [earlier, later] = a <= b ? [a, b] : [b, a];
          fc.pre(lastSeenAt <= earlier);
          // Not active earlier implies not active later (revoked stays revoked, expiry only moves on).
          expect(
            sessionState(row, earlier) === 'active' || sessionState(row, later) !== 'active',
          ).toBe(true);
        },
      ),
    );
  });
});

describe('shouldTouch', () => {
  it('waits a minute between writes', () => {
    expect(shouldTouch(0, 59_999)).toBe(false);
    expect(shouldTouch(0, 60_000)).toBe(true);
    expect(shouldTouch(0, 5 * DAY)).toBe(true);
  });

  it('does not write when the stored time is ahead of the clock', () => {
    expect(shouldTouch(10_000, 5_000)).toBe(false);
  });
});

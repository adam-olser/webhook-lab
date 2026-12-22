import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { backoffMs, nominalBackoffMs, type RetryPolicy } from './retry-policy';

const policy: RetryPolicy = { baseMs: 30_000, capMs: 3_600_000, retryAfterMaxMs: 3_600_000 };

describe('backoff', () => {
  it('nominal delays double from 30 s and total about 63 minutes over 8 attempts', () => {
    const delays = [1, 2, 3, 4, 5, 6, 7].map((n) => nominalBackoffMs(n, policy));
    expect(delays).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 960_000, 1_920_000]);
    expect(delays.reduce((a, b) => a + b, 0)).toBe(3_810_000);
  });

  it('can reach the cap', () => {
    expect(nominalBackoffMs(20, policy)).toBe(policy.capMs);
  });

  it('jittered delay stays within [0.8 x nominal, nominal] and never above the cap', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 40 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (n, r) => {
          const d = backoffMs(n, policy, () => r);
          const nominal = nominalBackoffMs(n, policy);
          expect(d).toBeGreaterThanOrEqual(Math.floor(nominal * 0.8));
          expect(d).toBeLessThanOrEqual(nominal);
          expect(d).toBeLessThanOrEqual(policy.capMs);
        },
      ),
    );
  });
});

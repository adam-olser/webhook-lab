import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_BUCKETS, pickBucketSeconds } from './time-buckets';

const H = 3600;

describe('pickBucketSeconds', () => {
  it.each([
    ['an hour', H, 60],
    ['six hours', 6 * H, 900],
    ['a day', 24 * H, 1800],
    ['a week', 7 * 24 * H, 10_800],
    ['a month', 31 * 24 * H, 86_400],
  ])('picks a readable step for %s', (_name, range, step) => {
    expect(pickBucketSeconds(range)).toBe(step);
  });

  it('never draws more than the maximum number of bars, up to a month', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 31 * 24 * H }), (range) => {
        expect(Math.ceil(range / pickBucketSeconds(range))).toBeLessThanOrEqual(MAX_BUCKETS);
      }),
    );
  });

  it('never picks a step under a minute, and a longer range never gets a finer step', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 31 * 24 * H }),
        fc.integer({ min: 1, max: 31 * 24 * H }),
        (a, b) => {
          const [short, long] = a <= b ? [a, b] : [b, a];
          expect(pickBucketSeconds(short)).toBeGreaterThanOrEqual(60);
          expect(pickBucketSeconds(long)).toBeGreaterThanOrEqual(pickBucketSeconds(short));
        },
      ),
    );
  });
});

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decideDemoReceipt, isFlaky, FLAKY_ATTEMPTS } from './demo-receipt';

const FLAKY = '00000000-0000-4000-8000-000000000005'; // random tail: 5 % 5 = 0
const STEADY = '00000000-0000-4000-8000-000000000001';
const uuid = fc.uuid();

describe('decideDemoReceipt', () => {
  it('refuses an unverified request whatever else is true', () => {
    for (const deliveryId of [FLAKY, STEADY])
      expect(decideDemoReceipt({ deliveryId, attempt: 1, verified: false })).toEqual({
        status: 401,
        body: 'signature not verified',
      });
  });

  it('accepts a verified delivery that is not flaky on its first attempt', () => {
    expect(decideDemoReceipt({ deliveryId: STEADY, attempt: 1, verified: true })).toEqual({
      status: 200,
      body: 'ok',
    });
  });

  it('makes a flaky delivery fail its first attempts and then accept it', () => {
    const attempts = [1, 2, 3, 4].map(
      (attempt) => decideDemoReceipt({ deliveryId: FLAKY, attempt, verified: true }).status,
    );
    expect(attempts).toEqual([503, 503, 200, 200]);
    expect(FLAKY_ATTEMPTS).toBe(2);
  });

  it('flakes about one delivery in five, and always settles by the third attempt', async () => {
    await fc.assert(
      fc.property(uuid, fc.integer({ min: FLAKY_ATTEMPTS + 1, max: 8 }), (deliveryId, attempt) => {
        expect(decideDemoReceipt({ deliveryId, attempt, verified: true }).status).toBe(200);
      }),
    );
    const ids = Array.from(
      { length: 2000 },
      (_, i) => `00000000-0000-4000-8000-${i.toString(16).padStart(12, '0')}`,
    );
    const share = ids.filter(isFlaky).length / ids.length;
    expect(share).toBeGreaterThan(0.15);
    expect(share).toBeLessThan(0.25);
  });

  it('does not let ids created in the same minute share one verdict (uuidv7 starts with a clock)', () => {
    // Real delivery ids: the same leading timestamp bits, a random tail.
    const burst = Array.from(
      { length: 500 },
      (_, i) =>
        `01a24670-${(i * 7919).toString(16).padStart(4, '0')}-7000-8000-${(i * 104729).toString(16).padStart(12, '0')}`,
    );
    const share = burst.filter(isFlaky).length / burst.length;
    expect(share).toBeGreaterThan(0.1);
    expect(share).toBeLessThan(0.3);
  });

  it('decides the same way every time for the same delivery', async () => {
    await fc.assert(
      fc.property(uuid, fc.integer({ min: 1, max: 8 }), (deliveryId, attempt) => {
        const a = decideDemoReceipt({ deliveryId, attempt, verified: true });
        expect(decideDemoReceipt({ deliveryId, attempt, verified: true })).toEqual(a);
      }),
    );
  });
});

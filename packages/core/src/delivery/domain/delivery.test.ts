import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decideAfterAttempt, decideReplay } from './delivery';
import type { Outcome } from './outcome';
import type { RetryPolicy } from './retry-policy';

const policy: RetryPolicy = { baseMs: 30_000, capMs: 3_600_000, retryAfterMaxMs: 3_600_000 };
const half = () => 1;
const decide = (o: Outcome, count: number, limit = 8) =>
  decideAfterAttempt({ outcome: o, attemptCount: count, attemptLimit: limit }, policy, half);

describe('decideAfterAttempt', () => {
  it('success succeeds', () => {
    expect(decide({ type: 'Success' }, 1)).toEqual({ next: 'succeeded' });
  });
  it('retryable below the limit goes back to pending with backoff', () => {
    expect(decide({ type: 'Retryable' }, 1)).toEqual({ next: 'pending', nextAttemptInMs: 30_000 });
  });
  it('retryable at the limit fails', () => {
    expect(decide({ type: 'Retryable' }, 8)).toMatchObject({ next: 'failed' });
  });
  it('Retry-After wins over backoff and is clamped to the maximum', () => {
    expect(decide({ type: 'Retryable', retryAfterMs: 90_000 }, 1)).toEqual({
      next: 'pending',
      nextAttemptInMs: 90_000,
    });
    expect(decide({ type: 'Retryable', retryAfterMs: 99_999_999 }, 1)).toEqual({
      next: 'pending',
      nextAttemptInMs: policy.retryAfterMaxMs,
    });
  });
  it('permanent and blocked fail', () => {
    expect(decide({ type: 'Permanent' }, 1)).toMatchObject({ next: 'failed' });
    expect(decide({ type: 'Blocked' }, 1)).toMatchObject({ next: 'failed' });
  });
  it('endpoint gone fails and deactivates the endpoint', () => {
    expect(decide({ type: 'EndpointGone' }, 1)).toEqual({
      next: 'failed',
      reason: 'gone_410',
      deactivateEndpoint: true,
    });
  });
  it('never schedules a retry once the limit is reached (property)', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 1, max: 20 }), (c, l) => {
        fc.pre(c <= l);
        const d = decide({ type: 'Retryable' }, c, l);
        expect(d.next === 'pending').toBe(c < l);
      }),
    );
  });
});

describe('decideReplay', () => {
  it.each(['succeeded', 'failed', 'cancelled'] as const)('allows replay from %s', (status) => {
    expect(decideReplay({ status, attemptCount: 8 }, 8)).toEqual({ ok: true, attemptLimit: 16 });
  });
  it.each(['pending', 'processing'] as const)('rejects replay from %s', (status) => {
    expect(decideReplay({ status, attemptCount: 1 }, 8)).toEqual({ ok: false });
  });
});

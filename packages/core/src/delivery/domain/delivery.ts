import type { Outcome } from './outcome';
import { backoffMs, type RetryPolicy } from './retry-policy';

export const DELIVERY_STATUSES = [
  'pending',
  'processing',
  'succeeded',
  'failed',
  'cancelled',
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export type Decision =
  | { readonly next: 'succeeded' }
  | { readonly next: 'pending'; readonly nextAttemptInMs: number }
  | {
      readonly next: 'failed';
      readonly reason: string;
      readonly deactivateEndpoint?: true;
    };

export interface AttemptResult {
  readonly outcome: Outcome;
  /** Attempts made including the one just finished. */
  readonly attemptCount: number;
  readonly attemptLimit: number;
}

/** What to do with a delivery after attempt N. The repository applies it as a guarded UPDATE. */
export function decideAfterAttempt(
  r: AttemptResult,
  policy: RetryPolicy,
  random: () => number,
): Decision {
  const o = r.outcome;
  switch (o.type) {
    case 'Success':
      return { next: 'succeeded' };
    case 'EndpointGone':
      return { next: 'failed', reason: 'gone_410', deactivateEndpoint: true };
    case 'Permanent':
      return { next: 'failed', reason: 'permanent' };
    case 'Blocked':
      return { next: 'failed', reason: 'blocked_ssrf' };
    case 'Retryable': {
      if (r.attemptCount >= r.attemptLimit) return { next: 'failed', reason: 'exhausted' };
      const delay =
        o.retryAfterMs === undefined
          ? backoffMs(r.attemptCount, policy, random)
          : Math.min(o.retryAfterMs, policy.retryAfterMaxMs);
      return { next: 'pending', nextAttemptInMs: delay };
    }
  }
}

export type ReplayDecision =
  { readonly ok: true; readonly attemptLimit: number } | { readonly ok: false };

/** Replay returns a finished delivery to pending with a fresh attempt budget (ADR 12). */
export function decideReplay(
  d: { readonly status: DeliveryStatus; readonly attemptCount: number },
  maxAttempts: number,
): ReplayDecision {
  switch (d.status) {
    case 'succeeded':
    case 'failed':
    case 'cancelled':
      return { ok: true, attemptLimit: d.attemptCount + maxAttempts };
    case 'pending':
    case 'processing':
      return { ok: false };
  }
}

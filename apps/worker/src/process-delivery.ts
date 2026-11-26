import {
  classify,
  decideAfterAttempt,
  type Config,
  type Queue,
  type RetryPolicy,
} from '@webhook-lab/core';
import {
  claimDelivery,
  loadDeliveryWork,
  recordAttempt,
  withTx,
  type Transition,
} from '@webhook-lab/db';
import type pg from 'pg';
import type { HttpSender } from './http/sender';

export interface WorkerDeps {
  readonly pool: pg.Pool;
  readonly queue: Queue;
  readonly send: HttpSender;
  readonly policy: RetryPolicy;
  readonly random: () => number;
  readonly config: Pick<Config, 'DELIVERY_TIMEOUT_MS'>;
  readonly log: (msg: string, fields?: Record<string, unknown>) => void;
}

/** Job handler: expected failures are recorded as outcomes, never thrown (rules §3.8). */
export async function processDelivery(deps: WorkerDeps, deliveryId: string): Promise<void> {
  const claim = await claimDelivery(deps.pool, deliveryId);
  if (claim.kind !== 'claimed') {
    deps.log('delivery not claimed', { deliveryId, reason: claim.kind });
    return;
  }
  const work = await loadDeliveryWork(deps.pool, deliveryId);
  if (!work) return;

  const report = await deps.send({
    url: work.target_url,
    body: work.raw_body,
    contentType: work.content_type ?? undefined,
    headers: {
      'webhook-id': deliveryId,
      'webhook-timestamp': String(Math.floor(Date.now() / 1000)),
      'idempotency-key': deliveryId,
    },
    timeoutMs: deps.config.DELIVERY_TIMEOUT_MS,
  });

  const decision = decideAfterAttempt(
    {
      outcome: classify(report.result),
      attemptCount: claim.attemptNumber,
      attemptLimit: claim.attemptLimit,
    },
    deps.policy,
    deps.random,
  );
  const transition: Transition = decision;

  const recorded = await withTx(deps.pool, (tx) =>
    recordAttempt(
      tx,
      { id: deliveryId, attemptNumber: claim.attemptNumber, trigger: claim.trigger },
      {
        startedAt: report.startedAt,
        finishedAt: report.finishedAt,
        responseStatus: report.responseStatus,
        responseHeaders: report.responseHeaders,
        responseBodyExcerpt: report.responseBodyExcerpt,
        errorCategory: report.result.kind === 'error' ? report.result.category : undefined,
        errorMessage: report.errorMessage,
        durationMs: report.durationMs,
      },
      transition,
    ),
  ); // false: guard mismatch, another worker took over; nothing was written
  if (!recorded) {
    deps.log('lease lost, result dropped', { deliveryId });
    return;
  }
  if (decision.next === 'pending') {
    await deps.queue.enqueue(deliveryId, { delayMs: decision.nextAttemptInMs });
  }
}

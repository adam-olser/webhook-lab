import {
  classify,
  decideAfterAttempt,
  decryptSecret,
  signWebhook,
  type Config,
  type DeliveryId,
  type Queue,
  type RetryPolicy,
} from '@webhook-lab/core';
import {
  cancelClaimed,
  claimDelivery,
  insertOutbox,
  markOutboxPublished,
  loadDeliveryWork,
  recordAttempt,
  withTx,
} from '@webhook-lab/db';
import type pg from 'pg';
import type { HttpSender } from './http/sender';
import type { WorkerMetrics } from './metrics';

export interface WorkerDeps {
  readonly pool: pg.Pool;
  readonly queue: Queue;
  readonly send: HttpSender;
  readonly policy: RetryPolicy;
  readonly random: () => number;
  readonly encryptionKey: Buffer;
  readonly metrics?: WorkerMetrics;
  readonly config: Pick<Config, 'DELIVERY_TIMEOUT_MS'>;
  readonly log: (msg: string, fields?: Record<string, unknown>) => void;
}

/** Job handler: expected failures are recorded as outcomes, never thrown (rules §3.8). */
export async function processDelivery(deps: WorkerDeps, deliveryId: DeliveryId): Promise<void> {
  const claim = await claimDelivery(deps.pool, deliveryId);
  if (claim.kind !== 'claimed') {
    deps.log('delivery not claimed', { deliveryId, reason: claim.kind });
    return;
  }
  const work = await loadDeliveryWork(deps.pool, deliveryId);
  if (!work) return;

  // The endpoint may have been disabled between enqueue and claim (review test 12).
  if (!work.is_active || work.archived_at !== null) {
    await cancelClaimed(deps.pool, deliveryId, claim.attemptNumber);
    return;
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const secrets = [decryptSecret(work.signing_secret_encrypted, deps.encryptionKey)];
  if (work.previous_valid && work.previous_signing_secret_encrypted !== null) {
    secrets.push(decryptSecret(work.previous_signing_secret_encrypted, deps.encryptionKey));
  }
  const signature = secrets
    .map((s) => signWebhook(s, deliveryId, timestamp, work.raw_body))
    .join(' ');

  const report = await deps.send({
    url: work.target_url,
    body: work.raw_body,
    contentType: work.content_type ?? undefined,
    headers: {
      'webhook-id': deliveryId,
      'webhook-timestamp': String(timestamp),
      'webhook-signature': signature,
      'idempotency-key': deliveryId,
    },
    timeoutMs: deps.config.DELIVERY_TIMEOUT_MS,
  });

  const outcome = classify(report.result);
  deps.metrics?.attempt(outcome.type, report.durationMs);
  const decision = decideAfterAttempt(
    {
      outcome,
      attemptCount: claim.attemptNumber,
      attemptLimit: claim.attemptLimit,
    },
    deps.policy,
    deps.random,
  );

  const recorded = await withTx(deps.pool, async (tx) => {
    const ok = await recordAttempt(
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
      decision,
    );
    // The retry announcement commits with the state change (outbox, ADR 9).
    if (ok && decision.next === 'pending') await insertOutbox(tx, [deliveryId]);
    return ok; // false: guard mismatch, another worker took over; nothing was written
  });
  if (!recorded) {
    deps.log('lease lost, result dropped', { deliveryId });
    return;
  }
  if (decision.next === 'pending') {
    // Fast path; if Redis is down the outbox dispatcher or the sweeper publishes it later.
    try {
      await deps.queue.enqueue(deliveryId, { delayMs: decision.nextAttemptInMs });
      await markOutboxPublished(deps.pool, [deliveryId]);
    } catch (e: unknown) {
      deps.log('retry enqueue failed, left to the outbox', {
        deliveryId,
        err: e instanceof Error ? e.message : String(e),
      });
    }
  }
}

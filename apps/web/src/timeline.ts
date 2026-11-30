import type { Attempt, Delivery } from './api';

export interface Step {
  key: string;
  tone: 'ok' | 'err' | 'wait' | 'idle';
  title: string;
  detail: string | null;
  at: string | null;
  /** Time since the previous step: the backoff wait, or the queue delay for attempt 1. */
  afterMs: number | null;
  durationMs: number | null;
}

const gap = (from: string | null, to: string): number | null =>
  from === null ? null : Math.max(0, new Date(to).getTime() - new Date(from).getTime());

/** Turns a delivery and its attempts into the story shown in the timeline. */
export function timelineSteps(d: Delivery, attempts: Attempt[]): Step[] {
  const steps: Step[] = [
    {
      key: 'queued',
      tone: 'idle',
      title: 'Queued',
      detail: null,
      at: d.createdAt,
      afterMs: null,
      durationMs: null,
    },
  ];
  let prev: string | null = d.createdAt;
  for (const a of attempts) {
    const ok = a.responseStatus !== null && a.responseStatus >= 200 && a.responseStatus < 300;
    steps.push({
      key: `attempt-${String(a.attemptNumber)}`,
      tone: ok ? 'ok' : 'err',
      title: `Attempt ${String(a.attemptNumber)} · ${String(a.responseStatus ?? a.errorCategory ?? '?')}`,
      detail: a.errorMessage ?? a.responseBodyExcerpt,
      at: a.requestStartedAt,
      afterMs: gap(prev, a.requestStartedAt),
      durationMs: a.durationMs,
    });
    prev = a.requestStartedAt;
  }
  const end = (tone: Step['tone'], title: string, detail: string | null, at: string | null) =>
    steps.push({ key: 'end', tone, title, detail, at, afterMs: null, durationMs: null });
  switch (d.status) {
    case 'succeeded':
      end('ok', 'Delivered', null, prev);
      break;
    case 'failed':
      end('err', 'Gave up', d.lastError, prev);
      break;
    case 'cancelled':
      end('idle', 'Cancelled', d.lastError, prev);
      break;
    case 'processing':
      end('wait', 'In flight', null, null);
      break;
    case 'pending':
      end('wait', d.nextAttemptAt === null ? 'Waiting' : 'Next attempt', null, d.nextAttemptAt);
      break;
    default:
      end('idle', d.status, null, null);
  }
  return steps;
}

export function formatMs(ms: number): string {
  if (ms < 1000) return `${String(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)} s`;
  return `${String(Math.floor(s / 60))} min ${String(Math.round(s % 60))} s`;
}

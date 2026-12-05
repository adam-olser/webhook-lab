import { describe, expect, it } from 'vitest';
import type { Delivery } from './api';
import { timelineSteps } from './timeline';

const base: Delivery = {
  id: 'd1',
  eventId: 'e1',
  sourceId: 's1',
  endpointId: 'p1',
  status: 'succeeded',
  attemptCount: 0,
  attemptLimit: 8,
  nextAttemptAt: null,
  lastError: null,
  createdAt: '2026-01-01T12:00:00.000Z',
};
const attempt = (n: number, at: string, status: number | null, extra = {}) => ({
  attemptNumber: n,
  trigger: 'auto',
  requestStartedAt: at,
  responseStatus: status,
  responseBodyExcerpt: null,
  errorCategory: null,
  errorMessage: null,
  durationMs: 120,
  ...extra,
});

describe('timelineSteps', () => {
  it('starts with the queued step and ends with Delivered for a first-try success', () => {
    const steps = timelineSteps(base, [attempt(1, '2026-01-01T12:00:00.500Z', 200)]);
    expect(steps.map((s) => s.title)).toEqual(['Queued', 'Attempt 1 · 200', 'Delivered']);
    expect(steps.map((s) => s.tone)).toEqual(['idle', 'ok', 'ok']);
    expect(steps[1]?.afterMs).toBe(500);
  });

  it('shows the wait between attempts, so backoff is visible', () => {
    const steps = timelineSteps({ ...base, status: 'succeeded' }, [
      attempt(1, '2026-01-01T12:00:00.000Z', 503),
      attempt(2, '2026-01-01T12:00:05.000Z', 200),
    ]);
    expect(steps[1]).toMatchObject({ tone: 'err', title: 'Attempt 1 · 503' });
    expect(steps[2]).toMatchObject({ tone: 'ok', afterMs: 5000 });
  });

  it('names a network error by category and carries the message', () => {
    const steps = timelineSteps({ ...base, status: 'failed', lastError: 'timeout' }, [
      attempt(1, '2026-01-01T12:00:01.000Z', null, {
        errorCategory: 'timeout',
        errorMessage: 'no response in 10s',
      }),
    ]);
    expect(steps[1]).toMatchObject({ title: 'Attempt 1 · timeout', detail: 'no response in 10s' });
    expect(steps.at(-1)).toMatchObject({ title: 'Gave up', tone: 'err', detail: 'timeout' });
  });

  it('shows the scheduled next attempt for a pending delivery', () => {
    const steps = timelineSteps(
      { ...base, status: 'pending', nextAttemptAt: '2026-01-01T12:00:30.000Z' },
      [attempt(1, '2026-01-01T12:00:00.000Z', 500)],
    );
    expect(steps.at(-1)).toMatchObject({
      title: 'Next attempt',
      tone: 'wait',
      at: '2026-01-01T12:00:30.000Z',
    });
  });

  it('marks cancelled and in-flight deliveries', () => {
    expect(timelineSteps({ ...base, status: 'cancelled' }, []).at(-1)).toMatchObject({
      title: 'Cancelled',
      tone: 'idle',
    });
    expect(timelineSteps({ ...base, status: 'processing' }, []).at(-1)).toMatchObject({
      title: 'In flight',
      tone: 'wait',
    });
  });
});

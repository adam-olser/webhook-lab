import type { Queryable } from '@webhook-lab/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startRetention } from './retention';

const NOW = new Date('2026-06-01T12:00:00Z');
const DAY = 86_400_000;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A database that records what it was asked, and can be told to fail one kind of statement. */
function fakeDb(failing = '') {
  const calls: { text: string; params: unknown[] | undefined }[] = [];
  const db: Queryable = {
    query: (text, params) => {
      calls.push({ text, params });
      return failing !== '' && text.includes(failing)
        ? Promise.reject(new Error(`${failing} down`))
        : Promise.resolve({ rows: [] });
    },
  };
  return { db, calls };
}

describe('retention', () => {
  it('also clears out stale sessions: expired, idle for 7 days, or long revoked', async () => {
    const { db, calls } = fakeDb();
    const log = vi.fn();
    const stop = startRetention(db, 30, 7, log, 1000, () => NOW);
    await vi.advanceTimersByTimeAsync(1000);
    stop();
    const sessions = calls.find((c) => c.text.includes('DELETE FROM sessions'));
    expect(sessions?.params).toEqual([NOW, new Date(NOW.getTime() - 7 * DAY)]);
    expect(log).toHaveBeenCalledWith(
      'retention purge',
      expect.objectContaining({ removedSessions: 0 }),
    );
  });

  it('keeps purging events as before, and one failing purge does not stop the other', async () => {
    const { db, calls } = fakeDb('DELETE FROM sessions');
    const log = vi.fn();
    const stop = startRetention(db, 30, 7, log, 1000, () => NOW);
    await vi.advanceTimersByTimeAsync(1000);
    stop();
    expect(calls.some((c) => c.text.includes('events'))).toBe(true);
    expect(log).toHaveBeenCalledWith(
      'retention failed',
      expect.objectContaining({ err: 'DELETE FROM sessions down' }),
    );
  });

  it('purges the operator account at the long period and limited accounts at the short one', async () => {
    const { db, calls } = fakeDb();
    const stop = startRetention(db, 30, 7, vi.fn(), 1000, () => NOW);
    await vi.advanceTimersByTimeAsync(1000);
    stop();
    const purge = calls.find((c) => c.text.includes('DELETE FROM events'));
    expect(purge?.params).toEqual([30, 7]);
  });
});

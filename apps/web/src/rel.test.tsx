// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { relativeTime } from './relative-time';
import { Rel } from './ui';

const NOW = new Date('2026-01-01T12:00:00Z').getTime();
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('relativeTime', () => {
  it.each([
    [0, '0s ago'],
    [4, '4s ago'],
    [59, '59s ago'],
    [60, '1m ago'],
    [130, '2m ago'],
    [3599, '59m ago'],
    [3600 + 8 * 60 + 30, '1h 8m ago'],
    [-12, 'in 12s'],
    [-125, 'in 2m'],
  ])('%is old reads %s', (seconds, text) => {
    expect(relativeTime(ago(seconds), NOW)).toBe(text);
  });
});

describe('Rel', () => {
  it('shows a dash for no time', () => {
    render(<Rel iso={null} />);
    expect(screen.getByText('-')).toBeTruthy();
  });

  it('runs one timer for any number of rows, and none once they are gone', () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const { unmount } = render(
      <>
        {Array.from({ length: 50 }, (_, i) => (
          <Rel key={i} iso={ago(i)} />
        ))}
      </>,
    );
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps counting seconds for a recent time', () => {
    render(<Rel iso={ago(10)} />);
    expect(screen.getByText('10s ago')).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByText('13s ago')).toBeTruthy();
  });

  it('does not re-render an old time every second, only when its text changes', () => {
    const old = vi.fn();
    const recent = vi.fn();
    render(
      <>
        <Profiler id="old" onRender={old}>
          <Rel iso={ago(125)} />
        </Profiler>
        <Profiler id="recent" onRender={recent}>
          <Rel iso={ago(5)} />
        </Profiler>
      </>,
    );
    for (let s = 0; s < 10; s++) {
      act(() => {
        vi.advanceTimersByTime(1000);
      });
    }
    expect(old).toHaveBeenCalledTimes(1); // "2m ago" is still "2m ago" ten seconds later
    expect(recent.mock.calls.length).toBeGreaterThan(5);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText('3m ago')).toBeTruthy();
    expect(old.mock.calls.length).toBeLessThanOrEqual(3);
  });
});

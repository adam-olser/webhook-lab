import { describe, expect, it } from 'vitest';
import { chartModel } from './Chart';

const p = (events: number, ok: number, failed: number) => ({
  t: '2026-01-01T00:00:00Z',
  events,
  ok,
  failed,
});

describe('chartModel', () => {
  it('scales every bar against the tallest value, stacking failed above ok', () => {
    const m = chartModel([p(2, 4, 0), p(1, 2, 2)], 200, 100);
    expect(m.max).toBe(4);
    expect(m.bars[0]).toMatchObject({ okH: 100, failH: 0 });
    expect(m.bars[1]).toMatchObject({ okH: 50, failH: 50 });
  });

  it('never divides by zero when there is no traffic', () => {
    const m = chartModel([p(0, 0, 0), p(0, 0, 0)], 200, 100);
    expect(m.max).toBe(1);
    expect(m.bars.every((b) => b.okH === 0 && b.failH === 0)).toBe(true);
  });

  it('draws the events line through the middle of each slot', () => {
    const m = chartModel([p(4, 4, 0), p(0, 0, 0)], 200, 100);
    expect(m.line).toBe('M50.0 0.0 L150.0 100.0');
  });

  it('handles an empty series', () => {
    expect(chartModel([], 200, 100)).toMatchObject({ bars: [], line: '' });
  });
});

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  barModel,
  brushRange,
  filterQuery,
  lastRange,
  resultText,
  toggle,
  type Bucket,
} from './explorer-model';

const bucket = (t: string, over: Partial<Bucket> = {}): Bucket => ({
  t,
  total: 0,
  delivered: 0,
  recovered: 0,
  pending: 0,
  failed: 0,
  cancelled: 0,
  none: 0,
  ...over,
});

describe('filterQuery', () => {
  it('writes each chosen value as a repeated parameter, and the range', () => {
    const q = new URLSearchParams(
      filterQuery(
        { types: ['qr.failed', 'qr.generated'], sourceIds: ['s1'], results: ['failed'] },
        { from: '2026-06-01T11:00:00.000Z', to: '2026-06-01T12:00:00.000Z' },
      ),
    );
    expect(q.getAll('types')).toEqual(['qr.failed', 'qr.generated']);
    expect(q.getAll('sourceIds')).toEqual(['s1']);
    expect(q.getAll('results')).toEqual(['failed']);
    expect(q.get('from')).toBe('2026-06-01T11:00:00.000Z');
    expect(q.get('to')).toBe('2026-06-01T12:00:00.000Z');
  });

  it('leaves out what is not chosen, and an open end of the range', () => {
    const q = filterQuery(
      { types: [], sourceIds: [], results: [] },
      { from: '2026-06-01T11:00:00.000Z' },
    );
    expect(q).toBe('from=2026-06-01T11%3A00%3A00.000Z');
  });
});

describe('lastRange', () => {
  it('starts that long before now and has no end, so the server picks round bucket edges', () => {
    expect(lastRange('6h', Date.parse('2026-06-01T12:00:00Z'))).toEqual({
      from: '2026-06-01T06:00:00.000Z',
    });
  });
});

describe('toggle', () => {
  it('adds a missing value and removes a present one, without touching the input', () => {
    const list = ['a', 'b'] as const;
    expect(toggle(list, 'c')).toEqual(['a', 'b', 'c']);
    expect(toggle(list, 'a')).toEqual(['b']);
    expect(list).toEqual(['a', 'b']);
  });
});

describe('barModel', () => {
  it('stacks the outcomes with the good at the bottom and the failures on top', () => {
    const [bar] = barModel(
      [bucket('t', { total: 10, delivered: 6, recovered: 2, pending: 1, failed: 1 })],
      100,
    );
    expect(bar?.segments.map((s) => s.kind)).toEqual([
      'delivered',
      'recovered',
      'pending',
      'failed',
    ]);
  });

  it('scales every bar to the tallest, and an empty bucket has no height', () => {
    const bars = barModel(
      [
        bucket('a', { total: 10, delivered: 10 }),
        bucket('b', { total: 5, delivered: 5 }),
        bucket('c'),
      ],
      100,
    );
    const height = (i: number) => bars[i]?.segments.reduce((n, s) => n + s.height, 0);
    expect(height(0)).toBe(100);
    expect(height(1)).toBe(50);
    expect(height(2)).toBe(0);
  });

  it('keeps a lone failure visible next to a huge count', () => {
    const [bar] = barModel([bucket('t', { total: 5001, delivered: 5000, failed: 1 })], 100);
    const failed = bar?.segments.find((s) => s.kind === 'failed');
    expect(failed?.height).toBeGreaterThanOrEqual(2);
  });

  it('folds cancelled and unmatched events into one muted segment', () => {
    const [bar] = barModel([bucket('t', { total: 3, cancelled: 1, none: 2 })], 100);
    expect(bar?.segments).toEqual([expect.objectContaining({ kind: 'other', count: 3 })]);
  });

  it('never gives a segment a negative height or a bar more than the chart height plus rounding', async () => {
    await fc.assert(
      fc.property(
        fc.array(
          fc.record({
            delivered: fc.nat(500),
            recovered: fc.nat(500),
            pending: fc.nat(500),
            failed: fc.nat(500),
            cancelled: fc.nat(500),
            none: fc.nat(500),
          }),
          { minLength: 1, maxLength: 60 },
        ),
        (rows) => {
          const buckets = rows.map((r, i) =>
            bucket(`t${String(i)}`, { ...r, total: Object.values(r).reduce((a, b) => a + b, 0) }),
          );
          for (const bar of barModel(buckets, 100)) {
            const h = bar.segments.reduce((n, s) => n + s.height, 0);
            expect(bar.segments.every((s) => s.height > 0)).toBe(true);
            expect(h).toBeLessThanOrEqual(100 + bar.segments.length * 2);
          }
        },
      ),
    );
  });
});

describe('brushRange', () => {
  const buckets = ['10:00', '10:30', '11:00', '11:30'].map((h) =>
    bucket(`2026-06-01T${h}:00.000Z`),
  );

  it('covers the dragged buckets from the start of the first to the end of the last', () => {
    expect(brushRange(buckets, 1800, 1, 2)).toEqual({
      from: '2026-06-01T10:30:00.000Z',
      to: '2026-06-01T11:30:00.000Z',
    });
  });

  it('does not care which way the drag went, and a click is one bucket', () => {
    expect(brushRange(buckets, 1800, 3, 1)).toEqual(brushRange(buckets, 1800, 1, 3));
    expect(brushRange(buckets, 1800, 2, 2)).toEqual({
      from: '2026-06-01T11:00:00.000Z',
      to: '2026-06-01T11:30:00.000Z',
    });
  });

  it('refuses an index outside the chart', () => {
    expect(brushRange(buckets, 1800, 0, 9)).toBeUndefined();
    expect(brushRange([], 1800, 0, 0)).toBeUndefined();
  });
});

describe('resultText', () => {
  const row = (result: Parameters<typeof resultText>[0]['result'], attempts: number) => ({
    result,
    attempts,
    deliveryCount: 1,
  });
  it.each([
    [row('delivered', 1), 'Delivered, 1 attempt'],
    [row('recovered', 3), 'Recovered, 3 attempts'],
    [row('failed', 8), 'Failed, 8 attempts'],
    [row('pending', 0), 'Waiting to send'],
    [row('pending', 2), 'Retrying'],
    [row('cancelled', 0), 'Cancelled'],
    [{ result: 'none' as const, attempts: 0, deliveryCount: 0 }, 'No delivery'],
  ])('words %j as "%s"', (input, text) => {
    expect(resultText(input)).toBe(text);
  });
});

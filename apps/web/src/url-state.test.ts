import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { RESULTS, WINDOW_KEYS } from './explorer-model';
import {
  parseDeliveries,
  parseExplorer,
  writeDeliveries,
  writeExplorer,
  writeRange,
  type DeliveriesState,
  type ExplorerState,
} from './url-state';

const NONE = { types: [], sourceIds: [], results: [] };
const ID = '01a24670-8c1e-7000-8000-000000000001';
const FROM = '2026-06-01T10:00:00.000Z';
const TO = '2026-06-01T12:00:00.000Z';

describe('parseExplorer', () => {
  it('is the last 24 hours with no filters when the address says nothing', () => {
    expect(parseExplorer('')).toEqual({ view: { window: '24h' }, selection: NONE });
    expect(parseExplorer('?utm_source=x&other=1')).toEqual({
      view: { window: '24h' },
      selection: NONE,
    });
  });

  it.each(WINDOW_KEYS)('reads period=%s', (period) => {
    expect(parseExplorer(`?period=${period}`).view).toEqual({ window: period });
  });

  it('drops a period it does not know instead of failing', () => {
    expect(parseExplorer('?period=3y').view).toEqual({ window: '24h' });
  });

  it('reads an exact range, which wins over a period', () => {
    expect(parseExplorer(`?period=6h&start=${FROM}&end=${TO}`).view).toEqual({
      range: { from: FROM, to: TO },
    });
  });

  it.each([
    ['only a start', `?start=${FROM}`],
    ['only an end', `?end=${TO}`],
    ['an end before the start', `?start=${TO}&end=${FROM}`],
    ['an empty range', `?start=${FROM}&end=${FROM}`],
    ['times that are not times', '?start=yesterday&end=today'],
    ['times without a zone', '?start=2026-06-01T10:00:00&end=2026-06-01T12:00:00'],
  ])('ignores %s', (_name, search) => {
    expect(parseExplorer(search).view).toEqual({ window: '24h' });
  });

  it('reads repeated filters, once each, and drops what is not valid', () => {
    const s = parseExplorer(
      `?type=qr.failed&type=qr.generated&type=qr.failed&type=&source=${ID}&source=nope&result=failed&result=bogus&result=recovered`,
    ).selection;
    expect(s.types).toEqual(['qr.failed', 'qr.generated']);
    expect(s.sourceIds).toEqual([ID]);
    expect(s.results).toEqual(['failed', 'recovered']);
  });

  it('keeps no more values than the API accepts', () => {
    const many = Array.from({ length: 30 }, (_, i) => `type=t${String(i)}`).join('&');
    expect(parseExplorer(`?${many}`).selection.types).toHaveLength(20);
  });
});

describe('writeExplorer', () => {
  const state = (over: Partial<ExplorerState>): ExplorerState => ({
    view: { window: '24h' },
    selection: NONE,
    ...over,
  });

  it('writes nothing for the defaults, so a plain page has a plain address', () => {
    expect(writeExplorer(state({}))).toBe('');
  });

  it('writes a period, or a range, never both', () => {
    expect(writeExplorer(state({ view: { window: '6h' } }))).toBe('?period=6h');
    expect(writeExplorer(state({ view: { range: { from: FROM, to: TO } } }))).toBe(
      `?start=${FROM}&end=${TO}`,
    );
  });

  it('writes each filter value on its own, in a fixed order', () => {
    expect(
      writeExplorer(
        state({
          view: { window: '7d' },
          selection: { types: ['qr.failed', 'qr.generated'], sourceIds: [ID], results: ['failed'] },
        }),
      ),
    ).toBe(`?period=7d&type=qr.failed&type=qr.generated&source=${ID}&result=failed`);
  });

  it('escapes what needs it', () => {
    const q = writeExplorer(state({ selection: { ...NONE, types: ['a b&c'] } }));
    expect(q).toBe('?type=a+b%26c');
    expect(parseExplorer(q).selection.types).toEqual(['a b&c']);
  });
});

describe('round trip', () => {
  const instant = fc.integer({ min: 1_700_000_000_000, max: 1_900_000_000_000 });
  const view = fc.oneof(
    fc.record({ window: fc.constantFrom(...WINDOW_KEYS) }),
    fc.tuple(instant, fc.integer({ min: 1, max: 31 * 86_400_000 })).map(([from, span]) => ({
      range: { from: new Date(from).toISOString(), to: new Date(from + span).toISOString() },
    })),
  );
  const selection = fc.record({
    types: fc.uniqueArray(fc.string({ minLength: 1, maxLength: 30 }), { maxLength: 6 }),
    sourceIds: fc.uniqueArray(fc.uuid(), { maxLength: 4 }),
    results: fc.uniqueArray(fc.constantFrom(...RESULTS), { maxLength: 6 }),
  });

  it('reads back whatever it writes', async () => {
    await fc.assert(
      fc.property(view, selection, (v, s) => {
        const state: ExplorerState = { view: v, selection: s };
        expect(parseExplorer(writeExplorer(state))).toEqual(state);
      }),
    );
  });
});

describe('deliveries', () => {
  it('is the last 24 hours with no status when the address says nothing', () => {
    expect(parseDeliveries('')).toEqual({ view: { window: '24h' }, status: undefined });
  });

  it('reads the same range as the events page, and a status', () => {
    expect(parseDeliveries('?period=6h&status=failed')).toEqual({
      view: { window: '6h' },
      status: 'failed',
    });
    expect(parseDeliveries(`?start=${FROM}&end=${TO}`).view).toEqual({
      range: { from: FROM, to: TO },
    });
  });

  it.each(['pending', 'processing', 'succeeded', 'failed', 'cancelled'])('reads status=%s', (s) => {
    expect(parseDeliveries(`?status=${s}`).status).toBe(s);
  });

  it('knows no other status, and drops a bad range like the events page does', () => {
    expect(parseDeliveries('?status=weird&period=3y')).toEqual({
      view: { window: '24h' },
      status: undefined,
    });
  });

  it('writes nothing for the defaults, and a range and a status when there are some', () => {
    expect(writeDeliveries({ view: { window: '24h' }, status: undefined })).toBe('');
    expect(writeDeliveries({ view: { window: '24h' }, status: 'failed' })).toBe('?status=failed');
    expect(writeDeliveries({ view: { window: '7d' }, status: 'failed' })).toBe(
      '?period=7d&status=failed',
    );
    expect(writeDeliveries({ view: { range: { from: FROM, to: TO } }, status: undefined })).toBe(
      `?start=${FROM}&end=${TO}`,
    );
  });

  it('reads back whatever it writes', async () => {
    const view = fc.oneof(
      fc.record({ window: fc.constantFrom(...WINDOW_KEYS) }),
      fc.constant({ range: { from: FROM, to: TO } }),
    );
    const status = fc.constantFrom(
      undefined,
      'pending',
      'processing',
      'succeeded',
      'failed',
      'cancelled',
    );
    await fc.assert(
      fc.property(view, status, (v, st) => {
        const state: DeliveriesState = { view: v, status: st };
        expect(parseDeliveries(writeDeliveries(state))).toEqual(state);
      }),
    );
  });
});

describe('writeRange', () => {
  it('writes the range alone, so it can follow you to another page', () => {
    expect(writeRange({ window: '24h' })).toBe('');
    expect(writeRange({ window: '6h' })).toBe('?period=6h');
    expect(writeRange({ range: { from: FROM, to: TO } })).toBe(`?start=${FROM}&end=${TO}`);
  });
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { Events } from './Events';

const NOW = Date.parse('2026-06-01T12:00:00Z');
export const S1 = '00000000-0000-4000-8000-000000000001';
const S2 = '00000000-0000-4000-8000-000000000002';
export const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
export const source = (id: string, name: string) => ({
  id,
  name,
  ingestKey: `k_${id}`,
  signed: false,
  createdAt: '2026-01-01T00:00:00.000Z',
});
export const row = (id: string, sourceId: string, eventType: string | null, over = {}) => ({
  id,
  sourceId,
  eventType,
  externalEventId: null,
  receivedAt: '2026-06-01T11:58:00.000Z',
  result: 'delivered',
  deliveryCount: 1,
  attempts: 1,
  nextAttemptAt: null,
  ...over,
});
const bucket = (t: string, over = {}) => ({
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

/** A fake API for the Events page, a clock, and the helpers the Events tests share. */
export function useEventsHarness() {
  beforeEach(() => {
    window.history.replaceState(null, '', '/events');
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (url.includes('/sources'))
          return json({ items: [source(S1, 'qr-studio'), source(S2, 'demo')], nextCursor: null });
        if (url.includes('/events/histogram'))
          return json({
            from: '2026-05-31T12:00:00.000Z',
            to: '2026-06-01T12:00:00.000Z',
            bucketSeconds: 1800,
            buckets: [
              bucket('2026-06-01T10:30:00.000Z', { total: 3, delivered: 3 }),
              bucket('2026-06-01T11:00:00.000Z', { total: 4, delivered: 3, failed: 1 }),
              bucket('2026-06-01T11:30:00.000Z', { total: 2, recovered: 2 }),
            ],
          });
        if (url.includes('/events/facets'))
          return json({
            types: [
              { value: 'qr.generated', count: 7 },
              { value: 'qr.failed', count: 2 },
            ],
            sources: [{ value: S1, count: 9 }],
            results: [{ value: 'delivered', count: 6 }],
          });
        if (url.includes('/events/e1aaaaaa-1/deliveries'))
          return json({ items: [], nextCursor: null });
        if (url.includes('/events/e1aaaaaa-1'))
          return json({
            ...row('e1aaaaaa-1', S1, 'qr.generated'),
            payload: { size: 512 },
            headers: {},
            requestId: 'req-1',
          });
        if (url.includes('/endpoints')) return json({ items: [], nextCursor: null });
        return json({
          items: [
            row('e1aaaaaa-1', S1, 'qr.generated'),
            row('e2bbbbbb-2', S2, null, { result: 'recovered', attempts: 3 }),
            row('e3cccccc-3', S1, 'qr.failed', { result: 'failed', attempts: 8 }),
            row('e4dddddd-4', S1, 'qr.generated', {
              result: 'pending',
              attempts: 1,
              nextAttemptAt: '2026-06-01T12:00:30.000Z',
            }),
          ],
          nextCursor: null,
        });
      }),
    );
  });
  afterEach(() => {
    cleanup();
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const renderEvents = (): void => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <Events />
      </QueryClientProvider>,
    );
  };
  const fetched = () =>
    vi.mocked(fetch).mock.calls.map(([url]) => (typeof url === 'string' ? url : ''));
  const last = (path: string) =>
    fetched()
      // The "has this account ever received an event" probe is not the list.
      .filter((u) => u.includes(path) && !/[?&]limit=1(&|$)/.test(u))
      .at(-1) ?? '';
  const at = <T,>(list: readonly T[], i: number): T => {
    const found = list[i];
    if (found === undefined) throw new Error(`nothing at ${String(i)}`);
    return found;
  };
  const firstRowTexts = async (): Promise<HTMLElement[]> =>
    within(await screen.findByRole('table')).findAllByText('qr.generated');
  const params = (url: string) => new URLSearchParams(url.split('?')[1] ?? '');

  return { renderEvents, fetched, last, at, firstRowTexts, params };
}

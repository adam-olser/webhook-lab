// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Events } from './Events';

const NOW = Date.parse('2026-06-01T12:00:00Z');
const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
const source = (id: string, name: string) => ({
  id,
  name,
  ingestKey: `k_${id}`,
  signed: false,
  createdAt: '2026-01-01T00:00:00.000Z',
});
const row = (id: string, sourceId: string, eventType: string | null, over = {}) => ({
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

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      if (url.includes('/sources'))
        return json({ items: [source('s1', 'qr-studio'), source('s2', 'demo')], nextCursor: null });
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
          sources: [{ value: 's1', count: 9 }],
          results: [{ value: 'delivered', count: 6 }],
        });
      if (url.includes('/events/e1aaaaaa-1/deliveries'))
        return json({ items: [], nextCursor: null });
      if (url.includes('/events/e1aaaaaa-1'))
        return json({
          ...row('e1aaaaaa-1', 's1', 'qr.generated'),
          payload: { size: 512 },
          headers: {},
          requestId: 'req-1',
        });
      if (url.includes('/endpoints')) return json({ items: [], nextCursor: null });
      return json({
        items: [
          row('e1aaaaaa-1', 's1', 'qr.generated'),
          row('e2bbbbbb-2', 's2', null, { result: 'recovered', attempts: 3 }),
          row('e3cccccc-3', 's1', 'qr.failed', { result: 'failed', attempts: 8 }),
          row('e4dddddd-4', 's1', 'qr.generated', {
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const renderEvents = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Events />
    </QueryClientProvider>,
  );
const fetched = () =>
  vi.mocked(fetch).mock.calls.map(([url]) => (typeof url === 'string' ? url : ''));
const last = (path: string) =>
  fetched()
    .filter((u) => u.includes(path))
    .at(-1) ?? '';
const at = <T,>(list: readonly T[], i: number): T => {
  const found = list[i];
  if (found === undefined) throw new Error(`nothing at ${String(i)}`);
  return found;
};
const firstRowTexts = async () =>
  within(await screen.findByRole('table')).findAllByText('qr.generated');
const params = (url: string) => new URLSearchParams(url.split('?')[1] ?? '');

describe('Events table', () => {
  it('shows type, source, what became of the delivery and when it arrived', async () => {
    renderEvents();
    const table = within(await screen.findByRole('table'));
    expect(await table.findByText('qr.failed')).toBeTruthy();
    expect(table.getByText('Delivered, 1 attempt')).toBeTruthy();
    expect(table.getByText('Recovered, 3 attempts')).toBeTruthy();
    expect(table.getByText('Failed, 8 attempts')).toBeTruthy();
    expect(table.getByText(/Retrying/)).toBeTruthy();
    expect(table.getByText('no type')).toBeTruthy();
    expect(table.getAllByText('qr-studio').length).toBeGreaterThan(0);
    expect(table.getByText('demo')).toBeTruthy();
  });

  it('opens the detail beside the table instead of over it', async () => {
    renderEvents();
    await userEvent.click(at(await firstRowTexts(), 0));
    const pane = await screen.findByRole('complementary', { name: 'Event detail' });
    expect(await within(pane).findByText('req-1')).toBeTruthy();
    expect(screen.getByRole('table')).toBeTruthy();
    expect(document.querySelector('.backdrop')).toBeNull();
  });

  it('closes the detail on Escape', async () => {
    renderEvents();
    await userEvent.click(at(await firstRowTexts(), 0));
    await screen.findByRole('complementary', { name: 'Event detail' });
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('complementary', { name: 'Event detail' })).toBeNull();
  });
});

describe('Events explorer', () => {
  it('asks for the last 24 hours, for the list, the chart and the filters alike', async () => {
    renderEvents();
    await screen.findByRole('table');
    for (const path of ['/events?', '/events/histogram?', '/events/facets?']) {
      const q = params(last(path));
      expect(q.get('from')).toBe('2026-05-31T12:00:00.000Z');
      expect(q.has('to')).toBe(false);
      expect(q.has('types')).toBe(false);
    }
  });

  it('changes the window with the range buttons', async () => {
    renderEvents();
    await screen.findByRole('table');
    await userEvent.click(screen.getByRole('button', { name: '6h' }));
    await vi.waitFor(() => {
      expect(params(last('/events?')).get('from')).toBe('2026-06-01T06:00:00.000Z');
    });
    expect(params(last('/events/histogram?')).get('from')).toBe('2026-06-01T06:00:00.000Z');
    expect(screen.getByRole('button', { name: '6h' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('narrows the list, the chart and the counts when a filter is ticked, and shows a chip', async () => {
    renderEvents();
    await screen.findByRole('table');
    const types = within(await screen.findByRole('group', { name: 'Type' }));
    await userEvent.click(types.getByRole('checkbox', { name: /qr\.failed/ }));
    await vi.waitFor(() => {
      expect(params(last('/events?')).getAll('types')).toEqual(['qr.failed']);
    });
    expect(params(last('/events/histogram?')).getAll('types')).toEqual(['qr.failed']);
    expect(params(last('/events/facets?')).getAll('types')).toEqual(['qr.failed']);
    expect(screen.getByRole('button', { name: 'Remove type: qr.failed' })).toBeTruthy();
  });

  it('drops a filter again from its chip', async () => {
    renderEvents();
    await screen.findByRole('table');
    const sourcesGroup = within(await screen.findByRole('group', { name: 'Source' }));
    await userEvent.click(sourcesGroup.getByRole('checkbox', { name: /qr-studio/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove source: qr-studio' }));
    await vi.waitFor(() => {
      expect(params(last('/events?')).has('sourceIds')).toBe(false);
    });
    expect(screen.queryByRole('button', { name: /Remove source/ })).toBeNull();
  });

  it('filters the list and the counts, not the chart, to a range picked on the chart', async () => {
    renderEvents();
    await screen.findByRole('table');
    const bars = await screen.findAllByTitle(/events?/);
    fireEvent.pointerDown(at(bars, 1));
    fireEvent.pointerEnter(at(bars, 2));
    fireEvent.pointerUp(at(bars, 2));
    await vi.waitFor(() => {
      expect(params(last('/events?')).get('from')).toBe('2026-06-01T11:00:00.000Z');
    });
    expect(params(last('/events?')).get('to')).toBe('2026-06-01T12:00:00.000Z');
    expect(params(last('/events/facets?')).get('to')).toBe('2026-06-01T12:00:00.000Z');
    expect(params(last('/events/histogram?')).has('to')).toBe(false);
    expect(await screen.findByText(/6 events selected/)).toBeTruthy();
  });

  it('makes a picked range the chart range on Zoom in, and goes back from its chip', async () => {
    renderEvents();
    await screen.findByRole('table');
    const bars = await screen.findAllByTitle(/events?/);
    fireEvent.pointerDown(at(bars, 0));
    fireEvent.pointerUp(at(bars, 0));
    await userEvent.click(await screen.findByRole('button', { name: 'Zoom in' }));
    await vi.waitFor(() => {
      expect(params(last('/events/histogram?')).get('from')).toBe('2026-06-01T10:30:00.000Z');
    });
    expect(params(last('/events/histogram?')).get('to')).toBe('2026-06-01T11:00:00.000Z');
    await userEvent.click(screen.getByRole('button', { name: 'Back to the last 24 hours' }));
    await vi.waitFor(() => {
      expect(params(last('/events/histogram?')).get('from')).toBe('2026-05-31T12:00:00.000Z');
    });
  });

  const quiet = (sources: unknown[]) =>
    vi.mocked(fetch).mockImplementation((url) => {
      const u = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
      if (u.includes('/events?')) return json({ items: [], nextCursor: null });
      if (u.includes('/sources')) return json({ items: sources, nextCursor: null });
      if (u.includes('/endpoints')) return json({ items: [], nextCursor: null });
      if (u.includes('/histogram'))
        return json({ from: '', to: '', bucketSeconds: 1800, buckets: [] });
      return json({ types: [], sources: [], results: [] });
    });

  it('says when nothing matches, and that a longer range may help', async () => {
    quiet([source('s1', 'qr-studio')]);
    renderEvents();
    expect(await screen.findByText(/No events match/)).toBeTruthy();
    expect(screen.queryByText('Nothing received yet')).toBeNull();
  });

  it('shows the first steps only when nothing is set up yet', async () => {
    quiet([]);
    renderEvents();
    expect(await screen.findByText('Nothing received yet')).toBeTruthy();
  });
});

// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Events } from './Events';

const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
const source = (id: string, name: string) => ({
  id,
  name,
  ingestKey: `k_${id}`,
  signed: false,
  createdAt: '2026-01-01T00:00:00.000Z',
});
const row = (id: string, sourceId: string, eventType: string | null) => ({
  id,
  sourceId,
  eventType,
  externalEventId: null,
  receivedAt: '2026-01-01T12:00:00.000Z',
});

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      if (url.includes('/sources'))
        return json({ items: [source('s1', 'qr-studio'), source('s2', 'demo')], nextCursor: null });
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
        items: [row('e1aaaaaa-1', 's1', 'qr.generated'), row('e2bbbbbb-2', 's2', null)],
        nextCursor: null,
      });
    }),
  );
});
afterEach(() => {
  cleanup();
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

describe('Events', () => {
  it('lists the type, the short id, the source and a muted no type', async () => {
    renderEvents();
    expect(await screen.findByText('qr.generated')).toBeTruthy();
    expect(screen.getByText('e1aaaaaa')).toBeTruthy();
    const table = within(screen.getByRole('table'));
    expect(await table.findByText('qr-studio')).toBeTruthy();
    expect(table.getByText('no type')).toBeTruthy();
    expect(table.getByText('demo')).toBeTruthy();
  });

  it('filters by source through the API', async () => {
    renderEvents();
    await screen.findByText('qr.generated');
    await userEvent.selectOptions(screen.getByLabelText('Source'), 'qr-studio');
    expect(fetched().some((u) => u.includes('/events?') && u.includes('sourceId=s1'))).toBe(true);
  });

  it('opens the detail beside the table instead of over it', async () => {
    renderEvents();
    await userEvent.click(await screen.findByText('qr.generated'));
    const pane = await screen.findByRole('complementary', { name: 'Event detail' });
    expect(await within(pane).findByText('req-1')).toBeTruthy();
    expect(within(pane).getByText('qr-studio')).toBeTruthy();
    expect(screen.getByRole('table')).toBeTruthy();
    expect(document.querySelector('.backdrop')).toBeNull();
  });

  it('closes the detail on Escape', async () => {
    renderEvents();
    await userEvent.click(await screen.findByText('qr.generated'));
    await screen.findByRole('complementary', { name: 'Event detail' });
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('complementary', { name: 'Event detail' })).toBeNull();
  });
});

// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Deliveries } from './Deliveries';

const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
const endpoint = (id: string, name: string) => ({
  id,
  name,
  targetUrl: 'https://example.com',
  isActive: true,
  disabledReason: null,
});
const delivery = (over: Record<string, unknown>) => ({
  id: 'd1',
  eventId: 'e1aaaaaa-1',
  endpointId: 'p1',
  status: 'succeeded',
  attemptCount: 1,
  attemptLimit: 8,
  nextAttemptAt: null,
  lastError: null,
  createdAt: '2026-01-01T12:00:00.000Z',
  ...over,
});

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      if (url.includes('/endpoints'))
        return json({
          items: [endpoint('p1', 'demo-receiver'), endpoint('p2', 'slack-relay')],
          nextCursor: null,
        });
      if (url.includes('/attempts')) return json({ items: [] });
      return json({
        items: [
          delivery({ id: 'd1' }),
          delivery({
            id: 'd2',
            endpointId: 'p2',
            status: 'failed',
            attemptCount: 8,
            lastError: 'exhausted',
          }),
          delivery({
            id: 'd3',
            endpointId: 'p2',
            status: 'pending',
            attemptCount: 2,
            nextAttemptAt: '2099-01-01T00:00:00.000Z',
          }),
        ],
        nextCursor: null,
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderIt = (status?: string, onStatus = vi.fn()) => {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Deliveries status={status} onStatus={onStatus} />
    </QueryClientProvider>,
  );
  return onStatus;
};
const fetched = () =>
  vi.mocked(fetch).mock.calls.map(([url]) => (typeof url === 'string' ? url : ''));

describe('Deliveries', () => {
  it('shows status, endpoint, event, attempts, next attempt and the last error', async () => {
    renderIt();
    const table = within(await screen.findByRole('table'));
    for (const heading of ['Status', 'Endpoint', 'Event', 'Attempts', 'Next attempt', 'Last error'])
      expect(table.getByRole('columnheader', { name: heading })).toBeTruthy();
    expect(await table.findByText('exhausted')).toBeTruthy();
    expect(table.getByText('8/8')).toBeTruthy();
    expect(table.getAllByText('slack-relay').length).toBe(2);
  });

  it('offers a replay for finished deliveries only', async () => {
    renderIt();
    await screen.findByText('exhausted');
    expect(screen.getAllByRole('button', { name: 'Replay' }).length).toBe(2);
  });

  it('filters by endpoint through the API', async () => {
    renderIt();
    await screen.findByText('exhausted');
    await userEvent.selectOptions(screen.getByLabelText('Endpoint'), 'slack-relay');
    expect(fetched().some((u) => u.includes('/deliveries?') && u.includes('endpointId=p2'))).toBe(
      true,
    );
  });

  it('names the status filter and lets you clear it', async () => {
    const onStatus = renderIt('failed');
    expect(await screen.findByText('Status: failed')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(onStatus).toHaveBeenCalledWith(undefined);
    expect(fetched().some((u) => u.includes('status=failed'))).toBe(true);
  });
});

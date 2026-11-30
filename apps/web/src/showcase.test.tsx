// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Showcase } from './Showcase';

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

const overview = {
  sources: [{ name: 'qr-studio' }],
  deliveries: { succeeded: 9, failed: 1, pending: 2 },
  events: { total: 1234, last24h: 56 },
  latencyMs: { p50: 12, p95: 340 },
};
const series = {
  bucketSeconds: 60,
  points: [{ t: '2026-01-01T12:00:00.000Z', events: 3, ok: 5, failed: 1 }],
};
const events = {
  items: [
    {
      id: 'e1',
      eventType: 'qr.generated',
      receivedAt: '2026-01-01T12:00:00.000Z',
      deliveries: [
        { endpoint: 'analytics', status: 'succeeded', attemptCount: 1, attemptLimit: 8 },
      ],
    },
  ],
};

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      if (url.includes('/public/overview')) return json(overview);
      if (url.includes('/public/timeseries')) return json(series);
      return json(events);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderIt = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Showcase />
    </QueryClientProvider>,
  );

describe('Showcase', () => {
  it('shows headline numbers, the source, and the recent events with their deliveries', async () => {
    renderIt();
    expect(await screen.findByText('1,234')).toBeTruthy();
    expect(screen.getByText('90%')).toBeTruthy();
    expect(screen.getByText('340 ms')).toBeTruthy();
    expect(screen.getByText(/qr-studio/)).toBeTruthy();
    expect(await screen.findByText('qr.generated')).toBeTruthy();
    expect(screen.getByText('analytics')).toBeTruthy();
  });

  it('never sends credentials', async () => {
    renderIt();
    await screen.findByText('qr.generated');
    for (const [, init] of vi.mocked(fetch).mock.calls) {
      expect(JSON.stringify(init ?? {})).not.toMatch(/authorization/i);
    }
  });

  it('reloads the chart when another window is picked', async () => {
    renderIt();
    await screen.findByText('1,234');
    await userEvent.click(screen.getByRole('button', { name: '6h' }));
    const urls = vi.mocked(fetch).mock.calls.map(([u]) => (typeof u === 'string' ? u : ''));
    expect(urls.some((u) => u.includes('window=6h'))).toBe(true);
  });

  it('says so when the operator has not enabled the public view', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => json({ error: { code: 'NOT_FOUND' } }, 404)),
    );
    renderIt();
    expect(await screen.findByText(/not enabled/i)).toBeTruthy();
  });
});

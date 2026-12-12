// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Usage } from './Usage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const amount = (used: number, max: number | null) => ({ used, max });
const body = (over = {}) => ({
  unlimited: false,
  sources: amount(1, 5),
  endpoints: amount(4, 5),
  apiKeys: amount(5, 5),
  eventsToday: amount(120, 1000),
  ...over,
});
const show = (res: Response | Promise<Response>) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(res)),
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Usage />
    </QueryClientProvider>,
  );
};
const ok = (b: unknown) => new Response(JSON.stringify(b));

describe('Usage', () => {
  it('shows what is used of each limit', async () => {
    show(ok(body()));
    expect(await screen.findByText('1 of 5')).toBeTruthy();
    expect(screen.getByText('120 of 1,000')).toBeTruthy();
    for (const name of ['Sources', 'Endpoints', 'API keys', 'Events in the last 24 hours'])
      expect(screen.getByText(name)).toBeTruthy();
    expect(screen.getAllByRole('meter')).toHaveLength(4);
  });

  it('says so when a limit is close or reached, and not before', async () => {
    show(ok(body({ sources: amount(3, 5), endpoints: amount(4, 5), apiKeys: amount(5, 5) })));
    expect(await screen.findByText('limit reached')).toBeTruthy();
    expect(screen.getAllByText('almost full')).toHaveLength(1);
    expect(screen.getAllByText(/almost full|limit reached/)).toHaveLength(2);
  });

  it('has nothing to show for an account without limits', async () => {
    show(
      ok(
        body({
          unlimited: true,
          sources: amount(9, null),
          endpoints: amount(9, null),
          apiKeys: amount(9, null),
          eventsToday: amount(9, null),
        }),
      ),
    );
    expect(await screen.findByText(/no limits on this account/i)).toBeTruthy();
    expect(screen.queryAllByRole('meter')).toHaveLength(0);
  });

  it('shows nothing, and no error, when the usage cannot be read', async () => {
    show(new Response('{}', { status: 500 }));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText('Usage')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

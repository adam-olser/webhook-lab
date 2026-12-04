// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Endpoints } from './Endpoints';

const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
const endpoint = (id: string, name: string, isActive: boolean, disabledReason: string | null) => ({
  id,
  name,
  targetUrl: `https://example.com/${name}`,
  isActive,
  disabledReason,
});

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      url.includes('/sources')
        ? json({ items: [], nextCursor: null })
        : json({
            items: [
              endpoint('p1', 'demo-receiver', true, null),
              endpoint('p2', 'old-crm', false, 'gone_410'),
              endpoint('p3', 'paused', false, 'manual'),
            ],
            nextCursor: null,
          }),
    ),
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
      <Endpoints />
    </QueryClientProvider>,
  );

describe('Endpoints', () => {
  it('shows active and disabled endpoints with the right action', async () => {
    renderIt();
    expect(await screen.findByText('demo-receiver')).toBeTruthy();
    expect(screen.getByText('active')).toBeTruthy();
    expect(screen.getByText('disabled: gone_410')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Disable' }).length).toBe(1);
    expect(screen.getAllByRole('button', { name: 'Enable' }).length).toBe(2);
  });

  it('explains in words why an endpoint is disabled', async () => {
    renderIt();
    expect(await screen.findByText(/answered 410 Gone/)).toBeTruthy();
    expect(screen.getByText(/Disabled by you/)).toBeTruthy();
  });
});

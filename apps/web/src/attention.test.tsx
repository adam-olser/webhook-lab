// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttentionBanner } from './AttentionBanner';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (res: Response) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(res)),
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AttentionBanner />
    </QueryClientProvider>,
  );
};
const answer = (endpoints: unknown[]) => new Response(JSON.stringify({ endpoints }));

describe('AttentionBanner', () => {
  it('names an endpoint the service turned off, and one that keeps failing', async () => {
    show(
      answer([
        { id: 'a', name: 'billing', reason: 'disabled' },
        { id: 'b', name: 'orders', reason: 'failing' },
      ]),
    );
    expect(await screen.findByText(/billing/)).toBeTruthy();
    expect(screen.getByText(/the service turned the endpoint off/)).toBeTruthy();
    expect(screen.getByText(/orders/)).toBeTruthy();
    expect(screen.getByText(/keep failing/)).toBeTruthy();
    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open endpoints' }).getAttribute('href')).toBe(
      '/endpoints',
    );
  });

  it('shows nothing when every endpoint is fine', async () => {
    show(answer([]));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows nothing, and no error, when it cannot be read', async () => {
    show(new Response('{}', { status: 500 }));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

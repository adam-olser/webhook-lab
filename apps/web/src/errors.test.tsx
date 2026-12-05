// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { createQueryClient } from './query-client';

const reply = (status: number, code: string) =>
  vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: { code } }), { status })));

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

const renderAdmin = () => {
  sessionStorage.setItem('webhook-lab-api-key', 'whk_old');
  window.history.replaceState(null, '', '/events');
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <App />
    </QueryClientProvider>,
  );
};

describe('a failed load', () => {
  it('says the key was not accepted on 401, and offers to sign in again', async () => {
    vi.stubGlobal('fetch', reply(401, 'UNAUTHORIZED'));
    renderAdmin();
    expect(await screen.findByText('That key was not accepted')).toBeTruthy();
    expect(screen.queryByText(/Is the API running/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
    expect(await screen.findByPlaceholderText('whk_...')).toBeTruthy();
    expect(sessionStorage.getItem('webhook-lab-api-key')).toBe('');
  });

  it('asks whether the API is running for any other failure', async () => {
    vi.stubGlobal('fetch', reply(500, 'INTERNAL'));
    renderAdmin();
    expect(await screen.findByText(/Could not load events. Is the API running/)).toBeTruthy();
    expect(screen.queryByText('That key was not accepted')).toBeNull();
  });
});

describe('polling after a failure', () => {
  const renderWithRealConfig = () => {
    sessionStorage.setItem('webhook-lab-api-key', 'whk_nope');
    window.history.replaceState(null, '', '/events');
    render(
      <QueryClientProvider client={createQueryClient()}>
        <App />
      </QueryClientProvider>,
    );
  };

  it('stops asking once a load has failed, so the error stays up instead of flickering', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = reply(401, 'UNAUTHORIZED');
    vi.stubGlobal('fetch', fetchMock);
    renderWithRealConfig();
    expect(await screen.findByText('That key was not accepted')).toBeTruthy();
    const calls = fetchMock.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(screen.getByText('That key was not accepted')).toBeTruthy();
    expect(fetchMock.mock.calls.length).toBe(calls);
    vi.useRealTimers();
  });

  it('offers a retry when the API is down, and recovers when it is back', async () => {
    let healthy = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        healthy
          ? Promise.resolve(
              new Response(JSON.stringify({ items: [], nextCursor: null, deliveries: {} })),
            )
          : Promise.resolve(
              new Response(JSON.stringify({ error: { code: 'INTERNAL' } }), { status: 500 }),
            ),
      ),
    );
    renderWithRealConfig();
    expect(await screen.findByText(/Could not load events/)).toBeTruthy();
    healthy = true;
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/Nothing received yet/)).toBeTruthy();
  });
});

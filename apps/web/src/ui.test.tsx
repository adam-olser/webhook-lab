// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { ToastProvider, useToast } from './toast';
import { Badge, Empty, GettingStarted, Rel, successRate } from './ui';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.useRealTimers();
});

describe('ui parts', () => {
  it('Badge carries the status as a class so it can be coloured', () => {
    render(<Badge status="failed" />);
    expect(screen.getByText('failed').className).toContain('failed');
  });

  it('Rel shows past and future times relative to now', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T12:00:00Z'));
    render(
      <>
        <Rel iso="2026-01-01T11:59:30Z" />
        <Rel iso="2026-01-01T12:02:05Z" />
        <Rel iso={null} />
      </>,
    );
    expect(screen.getByText('30s ago')).toBeTruthy();
    expect(screen.getByText('in 2m')).toBeTruthy();
    expect(screen.getByText('-')).toBeTruthy();
  });

  it('Empty renders its message', () => {
    render(<Empty>nothing here</Empty>);
    expect(screen.getByText('nothing here')).toBeTruthy();
  });
});

describe('toasts', () => {
  function Fire() {
    const toast = useToast();
    return (
      <button
        onClick={() => {
          toast('Replay queued');
          toast('Boom', 'err');
        }}
      >
        fire
      </button>
    );
  }

  it('shows a message, flags errors, and removes each after a few seconds', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Fire />
      </ToastProvider>,
    );
    act(() => {
      screen.getByText('fire').click();
    });
    expect(screen.getByText('Replay queued')).toBeTruthy();
    expect(screen.getByText('Boom').className).toContain('err');
    act(() => {
      vi.advanceTimersByTime(4100);
    });
    expect(screen.queryByText('Replay queued')).toBeNull();
  });
});

describe('successRate', () => {
  it('is the share of finished deliveries that succeeded', () => {
    expect(successRate({ succeeded: 3, failed: 1, pending: 9, cancelled: 5 })).toBe(75);
  });
  it('is null while nothing has finished, so the UI shows a dash not 0%', () => {
    expect(successRate({ pending: 4 })).toBeNull();
    expect(successRate({})).toBeNull();
  });
});

describe('GettingStarted', () => {
  it('walks through the three setup steps', () => {
    render(<GettingStarted />);
    expect(screen.getByText(/Create a source/)).toBeTruthy();
    expect(screen.getByText(/Create an endpoint/)).toBeTruthy();
    expect(screen.getByText(/Send a test event/)).toBeTruthy();
  });
});

describe('App', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ items: [], nextCursor: null, deliveries: {} }), {
            status: 200,
          }),
        ),
      ),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const renderApp = () =>
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <App />
      </QueryClientProvider>,
    );

  it('shows the public showcase to a visitor without a key', async () => {
    renderApp();
    expect(await screen.findByText(/Every event in\. Every delivery out/)).toBeTruthy();
    expect(screen.queryByPlaceholderText('whk_...')).toBeNull();
  });

  it('asks for an API key at /events, then stores it and shows the dashboard', async () => {
    window.history.replaceState(null, '', '/events');
    renderApp();
    await userEvent.type(await screen.findByPlaceholderText('whk_...'), 'whk_test');
    await userEvent.click(screen.getByText('Continue'));
    expect(sessionStorage.getItem('webhook-lab-api-key')).toBe('whk_test');
    expect(await screen.findByText('Sign out')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Events' })).toBeTruthy();
  });

  it('sends the key as a bearer token and shows the empty state', async () => {
    window.history.replaceState(null, '', '/events');
    sessionStorage.setItem('webhook-lab-api-key', 'whk_abc');
    renderApp();
    expect(await screen.findByText(/Nothing received yet/)).toBeTruthy();
    const calls = vi.mocked(fetch).mock.calls;
    const headers = calls[0]?.[1]?.headers as Record<string, string> | undefined;
    expect(headers?.authorization).toBe('Bearer whk_abc');
  });

  it('signing out returns to the key prompt', async () => {
    window.history.replaceState(null, '', '/events');
    sessionStorage.setItem('webhook-lab-api-key', 'whk_abc');
    renderApp();
    await userEvent.click(await screen.findByText('Sign out'));
    expect(await screen.findByPlaceholderText('whk_...')).toBeTruthy();
  });
});

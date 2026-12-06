// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

interface Server {
  config: { github: boolean; keyLogin: boolean } | 'broken';
  session: 'in' | 'out';
  managementStatus: number;
}
interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
}
let server: Server;
let calls: Call[];

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  server = { config: { github: true, keyLogin: true }, session: 'out', managementStatus: 200 };
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, method: init?.method ?? 'GET', headers });
      if (url.endsWith('/auth/config'))
        return server.config === 'broken'
          ? json({ error: { code: 'INTERNAL' } }, 500)
          : json(server.config);
      if (url.endsWith('/auth/session'))
        return server.session === 'in'
          ? json({ user: { id: 'u1', email: 'me@example.com', avatarUrl: null }, via: 'session' })
          : json({ error: { code: 'UNAUTHORIZED' } }, 401);
      if (url.endsWith('/auth/logout')) {
        server.session = 'out';
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      if (server.managementStatus !== 200)
        return json({ error: { code: 'UNAUTHORIZED' } }, server.managementStatus);
      return url.includes('/stats')
        ? json({ deliveries: {} })
        : json({ items: [], nextCursor: null });
    }),
  );
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  window.history.replaceState(null, '', '/');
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
const admin = () => {
  window.history.replaceState(null, '', '/events');
};
const probes = () => calls.filter((c) => c.url.endsWith('/auth/session'));

describe('the sign-in screen', () => {
  it('offers GitHub, and no key field, when the server only allows GitHub', async () => {
    server.config = { github: true, keyLogin: false };
    admin();
    renderApp();
    const link = await screen.findByRole('link', { name: 'Sign in with GitHub' });
    expect(link.getAttribute('href')).toBe('/api/v1/auth/github/login');
    expect(screen.queryByPlaceholderText('whk_...')).toBeNull();
  });

  it('offers the key field, and no GitHub link, when only keys are allowed', async () => {
    server.config = { github: false, keyLogin: true };
    admin();
    renderApp();
    expect(await screen.findByPlaceholderText('whk_...')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Sign in with GitHub' })).toBeNull();
  });

  it('offers both when both are on', async () => {
    admin();
    renderApp();
    expect(await screen.findByRole('link', { name: 'Sign in with GitHub' })).toBeTruthy();
    expect(screen.getByPlaceholderText('whk_...')).toBeTruthy();
  });

  it('falls back to the key field when the configuration cannot be read', async () => {
    server.config = 'broken';
    admin();
    renderApp();
    expect(await screen.findByPlaceholderText('whk_...')).toBeTruthy();
  });

  it.each([
    ['denied', /not allowed to sign in/i],
    ['failed', /did not complete/i],
    ['new', /younger than 30 days/i],
    ['full', /no room for new accounts/i],
    ['busy', /too many accounts .* this address/i],
  ])('explains a %s sign-in that GitHub sent the browser back with', async (code, message) => {
    window.history.replaceState(null, '', `/events?login=${code}`);
    renderApp();
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sign in with GitHub' })).toBeTruthy();
  });
});

describe('a browser session', () => {
  it('opens the dashboard with no key stored and no Authorization header sent', async () => {
    server.session = 'in';
    admin();
    renderApp();
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeTruthy();
    expect(sessionStorage.getItem('webhook-lab-api-key')).toBeNull();
    const management = calls.filter((c) => !c.url.includes('/auth/'));
    expect(management.length).toBeGreaterThan(0);
    expect(management.every((c) => c.headers.authorization === undefined)).toBe(true);
  });

  it('sends the custom header on a change, and only on a change', async () => {
    server.session = 'in';
    admin();
    renderApp();
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    const logout = calls.find((c) => c.url.endsWith('/auth/logout'));
    expect(logout?.method).toBe('POST');
    expect(logout?.headers['x-requested-with']).toBe('webhook-lab');
    expect(
      calls
        .filter((c) => c.method === 'GET')
        .every((c) => c.headers['x-requested-with'] === undefined),
    ).toBe(true);
  });

  it('signs out on the server and returns to the sign-in screen', async () => {
    server.session = 'in';
    admin();
    renderApp();
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('link', { name: 'Sign in with GitHub' })).toBeTruthy();
    expect(server.session).toBe('out');
  });

  it('says you were signed out when the session ends mid-way, and offers to sign in again', async () => {
    server.session = 'in';
    admin();
    renderApp();
    await screen.findByRole('navigation', { name: 'Main' });
    server.managementStatus = 401;
    await userEvent.click(screen.getByRole('link', { name: 'Sources' }));
    expect(await screen.findByText('You were signed out')).toBeTruthy();
    expect(screen.queryByText(/key was not accepted/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
    expect(await screen.findByRole('link', { name: 'Sign in with GitHub' })).toBeTruthy();
  });
});

describe('who gets asked', () => {
  it('does not ask a visitor of the showcase whether they are signed in', async () => {
    renderApp();
    await screen.findByText(/Every event in/);
    expect(probes()).toHaveLength(0);
  });

  it('asks, and opens the dashboard at /events, for a browser that signed in before', async () => {
    localStorage.setItem('webhook-lab-signed-in', '1');
    server.session = 'in';
    admin();
    renderApp();
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeTruthy();
    expect(probes()).toHaveLength(1);
  });

  it('keeps / the showcase for everyone, with a way to the dashboard for a returning browser', async () => {
    localStorage.setItem('webhook-lab-signed-in', '1');
    server.session = 'in';
    renderApp();
    expect(await screen.findByText(/Every event in/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Dashboard' }).getAttribute('href')).toBe('/events');
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
  });

  it('forgets the hint once the session is gone', async () => {
    localStorage.setItem('webhook-lab-signed-in', '1');
    renderApp();
    await screen.findByText(/Every event in|Sign in/);
    await vi.waitFor(() => {
      expect(localStorage.getItem('webhook-lab-signed-in')).toBeNull();
    });
  });

  it('still takes a pasted key without asking the server who it is', async () => {
    sessionStorage.setItem('webhook-lab-api-key', 'whk_pasted');
    admin();
    renderApp();
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeTruthy();
    expect(probes()).toHaveLength(0);
    expect(calls.some((c) => c.headers.authorization === 'Bearer whk_pasted')).toBe(true);
  });
});

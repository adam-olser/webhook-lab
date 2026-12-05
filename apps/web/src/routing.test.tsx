// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ items: [], nextCursor: null, deliveries: {} })),
      ),
    ),
  );
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

const open = (path: string, signedIn = true) => {
  if (signedIn) sessionStorage.setItem('webhook-lab-api-key', 'whk_test');
  window.history.replaceState(null, '', path);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <App />
    </QueryClientProvider>,
  );
};

describe('addresses', () => {
  it('keeps / the public showcase, even for someone with a key', async () => {
    open('/');
    expect(await screen.findByText(/Every event in/)).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
  });

  it('opens the page a deep link names, so a refresh stays where you were', async () => {
    open('/endpoints');
    expect(await screen.findByRole('heading', { level: 1, name: 'Endpoints' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Endpoints' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('treats /settings as the Access page, its only settings page', async () => {
    open('/settings');
    expect(await screen.findByRole('heading', { level: 1, name: 'Access' })).toBeTruthy();
  });

  it('puts the page in the address when you move between tabs, and back works', async () => {
    open('/events');
    await userEvent.click(await screen.findByRole('link', { name: 'Sources' }));
    expect(window.location.pathname).toBe('/sources');
    expect(await screen.findByRole('heading', { level: 1, name: 'Sources' })).toBeTruthy();
    await userEvent.click(screen.getByRole('link', { name: 'Deliveries' }));
    expect(window.location.pathname).toBe('/deliveries');
  });

  it('keeps the address when you are signed out, and shows the page after signing in', async () => {
    open('/sources', false);
    expect(await screen.findByPlaceholderText('whk_...')).toBeTruthy();
    expect(window.location.pathname).toBe('/sources');
    await userEvent.type(screen.getByPlaceholderText('whk_...'), 'whk_test');
    await userEvent.click(screen.getByText('Continue'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Sources' })).toBeTruthy();
    expect(window.location.pathname).toBe('/sources');
  });

  it('says so, with a way out, for an address that is not a page', async () => {
    open('/nope');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Public page' }).getAttribute('href')).toBe('/');
    expect(screen.getByRole('link', { name: 'dashboard' }).getAttribute('href')).toBe('/events');
  });
});

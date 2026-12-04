// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

const reply = (status: number, code: string) =>
  vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: { code } }), { status })));

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  window.location.hash = '';
  vi.unstubAllGlobals();
});

const renderAdmin = () => {
  sessionStorage.setItem('webhook-lab-api-key', 'whk_old');
  window.location.hash = '#/admin';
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
    expect(screen.getByPlaceholderText('whk_...')).toBeTruthy();
    expect(sessionStorage.getItem('webhook-lab-api-key')).toBe('');
  });

  it('asks whether the API is running for any other failure', async () => {
    vi.stubGlobal('fetch', reply(500, 'INTERNAL'));
    renderAdmin();
    expect(await screen.findByText(/Could not load events. Is the API running/)).toBeTruthy();
    expect(screen.queryByText('That key was not accepted')).toBeNull();
  });
});

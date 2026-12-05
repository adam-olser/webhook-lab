// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

describe('sign in', () => {
  it('explains where a key comes from and keeps the way back to the showcase', async () => {
    window.history.replaceState(null, '', '/events');
    render(
      <QueryClientProvider client={new QueryClient()}>
        <App />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeTruthy();
    expect(screen.getByLabelText('API key')).toBeTruthy();
    expect(screen.getByText(/pnpm seed/)).toBeTruthy();
    expect(screen.getByText(/this browser tab/)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /View the public showcase/ }).getAttribute('href'),
    ).toBe('/');
  });
});

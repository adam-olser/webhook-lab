// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Access } from './Access';
import { ApiError, friendlyError } from './api';
import { SignOutContext } from './session';
import { Sources } from './Sources';
import { ToastProvider } from './toast';

const limit = (kind: string, max: number) =>
  new ApiError(403, 'LIMIT_REACHED', { limit: kind, max });

describe('friendlyError', () => {
  it('says which limit was reached, its number, and what frees room', () => {
    expect(friendlyError(limit('sources', 5))).toBe(
      'You have reached the limit of 5 sources on this account.',
    );
    expect(friendlyError(limit('endpoints', 3))).toBe(
      'You have reached the limit of 3 endpoints on this account. Archive one to add another.',
    );
    expect(friendlyError(limit('api_keys', 5))).toBe(
      'You have reached the limit of 5 API keys on this account. Revoke an unused one to add another.',
    );
  });

  it('explains the daily event limit without a number it may not have', () => {
    expect(friendlyError(new ApiError(429, 'DAILY_LIMIT_REACHED'))).toBe(
      'Daily event limit reached. It resets as older events age out; try again in about an hour.',
    );
  });

  it('keeps the old message for anything else, including a limit it cannot read', () => {
    expect(friendlyError(new ApiError(500, 'INTERNAL'))).toBe('500 INTERNAL');
    expect(friendlyError(new ApiError(403, 'LIMIT_REACHED'))).toBe('403 LIMIT_REACHED');
    expect(friendlyError(new ApiError(403, 'LIMIT_REACHED', { limit: 'sources' }))).toBe(
      '403 LIMIT_REACHED',
    );
    expect(friendlyError(limit('unknown_kind', 5))).toBe('403 LIMIT_REACHED');
    expect(friendlyError(new Error('network down'))).toBe('network down');
  });
});

const refuse = (kind: string) =>
  new Response(
    JSON.stringify({ error: { code: 'LIMIT_REACHED', details: { limit: kind, max: 5 } } }),
    {
      status: 403,
    },
  );

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'POST' && url.endsWith('/sources')) return Promise.resolve(refuse('sources'));
      if (method === 'POST' && url.endsWith('/api-keys'))
        return Promise.resolve(refuse('api_keys'));
      return Promise.resolve(new Response(JSON.stringify({ items: [] })));
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ToastProvider>
        <SignOutContext.Provider value={vi.fn()}>{ui}</SignOutContext.Provider>
      </ToastProvider>
    </QueryClientProvider>,
  );

describe('a refused create', () => {
  it('tells you the source limit was reached', async () => {
    wrap(<Sources />);
    await userEvent.type(await screen.findByPlaceholderText('New source name'), 'shop');
    await userEvent.click(screen.getByRole('button', { name: 'Create source' }));
    expect(
      await screen.findByText('You have reached the limit of 5 sources on this account.'),
    ).toBeTruthy();
  });

  it('tells you the API key limit was reached', async () => {
    wrap(<Access />);
    await userEvent.type(await screen.findByLabelText('Name'), 'ci');
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }));
    expect(
      await screen.findByText(
        'You have reached the limit of 5 API keys on this account. Revoke an unused one to add another.',
      ),
    ).toBeTruthy();
  });
});

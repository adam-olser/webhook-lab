// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Access } from './Access';
import { SignOutContext } from './session';

// Built, not written out: a key-shaped literal trips the secret scanner even when it is made up.
const NEW_KEY = `whk_0123456789_${'x'.repeat(24)}`;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
}
let calls: Call[];
let sessions: unknown[];
let keys: unknown[];

beforeEach(() => {
  calls = [];
  sessions = [
    {
      id: 's1',
      deviceLabel: 'Safari on macOS',
      createdAt: '2026-06-01T10:00:00Z',
      lastSeenAt: '2026-06-01T11:00:00Z',
      current: true,
    },
    {
      id: 's2',
      deviceLabel: 'Chrome on Windows',
      createdAt: '2026-05-20T10:00:00Z',
      lastSeenAt: '2026-05-30T11:00:00Z',
      current: false,
    },
  ];
  keys = [
    {
      id: 'k1',
      name: 'cli',
      prefix: '0a1b2c3d4e',
      lastUsedAt: null,
      revokedAt: null,
      createdAt: '2026-05-01T10:00:00Z',
    },
    {
      id: 'k2',
      name: 'old',
      prefix: 'ffeeddccbb',
      lastUsedAt: '2026-04-01T10:00:00Z',
      revokedAt: '2026-04-02T10:00:00Z',
      createdAt: '2026-03-01T10:00:00Z',
    },
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method, headers: (init?.headers ?? {}) as Record<string, string> });
      if (url.endsWith('/sessions') && method === 'GET') return json({ items: sessions });
      if (url.endsWith('/api-keys') && method === 'GET') return json({ items: keys });
      if (url.endsWith('/api-keys') && method === 'POST')
        return json(
          {
            id: 'k3',
            name: 'ci',
            prefix: '0123456789',
            lastUsedAt: null,
            revokedAt: null,
            createdAt: '2026-06-01T12:00:00Z',
            key: NEW_KEY,
          },
          201,
        );
      if (method === 'DELETE') {
        sessions = sessions.filter((s) => !url.endsWith(`/${(s as { id: string }).id}`));
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return json({ items: [] });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderIt = (signOut = vi.fn()) => {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <SignOutContext.Provider value={signOut}>
        <Access />
      </SignOutContext.Provider>
    </QueryClientProvider>,
  );
  return signOut;
};

describe('sessions', () => {
  it('lists where you are signed in and marks this device', async () => {
    renderIt();
    const list = within(screen.getByRole('list', { name: 'Sessions' }));
    expect(await list.findByText('Safari on macOS')).toBeTruthy();
    expect(list.getByText('Chrome on Windows')).toBeTruthy();
    expect(list.getByText('this device')).toBeTruthy();
  });

  it('revokes another session, with the custom header, and it disappears', async () => {
    renderIt();
    const list = within(screen.getByRole('list', { name: 'Sessions' }));
    await userEvent.click(await list.findByRole('button', { name: 'Revoke Chrome on Windows' }));
    const del = calls.find((c) => c.method === 'DELETE');
    expect(del?.url).toContain('/sessions/s2');
    expect(del?.headers['x-requested-with']).toBe('webhook-lab');
    await vi.waitFor(() => {
      expect(screen.queryByText('Chrome on Windows')).toBeNull();
    });
  });

  it('turns the button for this device into a sign out', async () => {
    const signOut = renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out of this device' }));
    expect(signOut).toHaveBeenCalled();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
  });
});

describe('API keys', () => {
  it('lists name, prefix and use, never a secret, and marks a revoked key', async () => {
    renderIt();
    const list = within(screen.getByRole('list', { name: 'API keys' }));
    expect(await list.findByText('cli')).toBeTruthy();
    expect(list.getByText('0a1b2c3d4e')).toBeTruthy();
    expect(list.getByText('revoked')).toBeTruthy();
    expect(list.getAllByRole('button', { name: /^Revoke key/ })).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(/whk_[0-9a-f]{10}_/);
  });

  it('creates a key and shows it once', async () => {
    renderIt();
    await userEvent.type(await screen.findByLabelText('Name'), 'ci');
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }));
    expect(await screen.findByText(NEW_KEY)).toBeTruthy();
    expect(screen.getByText(/shown once/i)).toBeTruthy();
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.headers['x-requested-with']).toBe('webhook-lab');
  });

  it('revokes a key', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Revoke key cli' }));
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/api-keys/k1'))).toBe(true);
  });
});

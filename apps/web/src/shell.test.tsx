// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { Badge, STATUSES } from './ui';

const json = (body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));

beforeEach(() => {
  sessionStorage.setItem('webhook-lab-api-key', 'whk_abc');
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      url.includes('/stats')
        ? json({ deliveries: { succeeded: 3, failed: 1, pending: 2 } })
        : json({ items: [], nextCursor: null }),
    ),
  );
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

const renderApp = () => {
  window.history.replaceState(null, '', '/events');
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <App />
    </QueryClientProvider>,
  );
};

describe('admin shell', () => {
  it('has a main navigation with the four pages, and Events is current first', async () => {
    renderApp();
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    for (const page of ['Events', 'Deliveries', 'Sources', 'Endpoints']) {
      expect(within(nav).getByRole('link', { name: page })).toBeTruthy();
    }
    expect(within(nav).getByRole('link', { name: 'Events' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(
      within(nav).getByRole('link', { name: 'Sources' }).getAttribute('aria-current'),
    ).toBeNull();
  });

  it('titles each page and says in one line what it is for', async () => {
    renderApp();
    expect(await screen.findByRole('heading', { level: 1, name: 'Events' })).toBeTruthy();
    expect(screen.getByText(/newest first/)).toBeTruthy();

    await userEvent.click(screen.getByRole('link', { name: 'Sources' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Sources' })).toBeTruthy();
    expect(screen.getByText(/Subscribe endpoints to it/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sources' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Events' }).getAttribute('aria-current')).toBeNull();
  });

  it('keeps the live indicator, the public page link and sign out in the rail', async () => {
    window.history.replaceState(null, '', '/events');
    renderApp();
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).getByText('Live, every 3 s')).toBeTruthy();
    expect(within(nav).getByRole('link', { name: 'Public page' }).getAttribute('href')).toBe('/');
    expect(within(nav).getByRole('link', { name: 'Docs' }).getAttribute('href')).toBe('/docs');
    await userEvent.click(within(nav).getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByPlaceholderText('whk_...')).toBeTruthy();
  });
});

describe('delivery stats bar', () => {
  it('shows the success rate and one button per status with its count', async () => {
    renderApp();
    expect(await screen.findByText('75%')).toBeTruthy();
    const group = screen.getByRole('group', { name: 'Filter deliveries by status' });
    expect(within(group).getByRole('button', { name: '1 failed' })).toBeTruthy();
    expect(within(group).getByRole('button', { name: '2 pending' })).toBeTruthy();
    expect(within(group).getByRole('button', { name: '0 cancelled' })).toBeTruthy();
  });

  it('opens Deliveries filtered by the picked status', async () => {
    renderApp();
    await userEvent.click(await screen.findByRole('button', { name: '1 failed' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Deliveries' })).toBeTruthy();
    const urls = vi.mocked(fetch).mock.calls.map(([url]) => (typeof url === 'string' ? url : ''));
    expect(urls.some((u) => u.includes('/deliveries?') && u.includes('status=failed'))).toBe(true);
    expect(screen.getByRole('button', { name: '1 failed' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });
});

describe('status filter toggle', () => {
  it('clears the filter when the active status is clicked again', async () => {
    renderApp();
    await userEvent.click(await screen.findByRole('button', { name: '1 failed' }));
    expect(screen.getByRole('button', { name: '1 failed' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    await userEvent.click(screen.getByRole('button', { name: '1 failed' }));
    expect(screen.getByRole('button', { name: '1 failed' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Deliveries' })).toBeTruthy();
  });
});

describe('Badge', () => {
  it('pairs the colour with a shape that differs for every status', () => {
    const shapes = new Set<string>();
    for (const status of STATUSES) {
      const { container, unmount } = render(<Badge status={status} />);
      const svg = container.querySelector('svg');
      expect(svg?.getAttribute('aria-hidden')).toBe('true');
      shapes.add(svg?.innerHTML ?? '');
      expect(screen.getByText(status)).toBeTruthy();
      unmount();
    }
    expect(shapes.size).toBe(STATUSES.length);
  });
});

// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Onboarding } from './Onboarding';
import { ToastProvider } from './toast';

const S1 = '00000000-0000-4000-8000-000000000001';
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
const source = {
  id: S1,
  name: 'qr-studio',
  ingestKey: 'k',
  signed: false,
  createdAt: '2026-12-04T10:00:00Z',
};
const endpoint = {
  id: 'p1',
  name: 'demo-receiver',
  targetUrl: 'https://example.com',
  isActive: true,
  disabledReason: null,
};

/** What the account has: its sources and endpoints; a POST is the test event. */
function account(have: { sources?: unknown[]; endpoints?: unknown[]; deliveries?: number }) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') return json({});
      if (init?.method === 'POST' && url.endsWith('/test-event'))
        return json({ eventId: 'e1', deliveries: have.deliveries ?? 1 });
      if (init?.method === 'POST') return json({ id: url.endsWith('/sources') ? S1 : 'p1' });
      if (url.includes('/sources')) return json({ items: have.sources ?? [], nextCursor: null });
      return json({ items: have.endpoints ?? [], nextCursor: null });
    }),
  );
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderIt = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ToastProvider>
        <Onboarding />
      </ToastProvider>
    </QueryClientProvider>,
  );
const steps = () =>
  within(screen.getByRole('list', { name: 'First steps' })).getAllByRole('listitem');
const done = (li: HTMLElement) => within(li).queryByText('Done') !== null;

describe('Onboarding', () => {
  it('starts at the first step for an account with nothing in it', async () => {
    account({});
    renderIt();
    expect(await screen.findByText('Nothing received yet')).toBeTruthy();
    await vi.waitFor(() => {
      expect(steps().map(done)).toEqual([false, false, false]);
    });
    expect(screen.getByRole('link', { name: 'Create a source' }).getAttribute('href')).toBe(
      '/sources',
    );
  });

  it('marks a step done from what the account has, in words and not only in colour', async () => {
    account({ sources: [source] });
    renderIt();
    await vi.waitFor(() => {
      expect(steps().map(done)).toEqual([true, false, false]);
    });
    expect(screen.getByRole('link', { name: 'Create an endpoint' }).getAttribute('href')).toBe(
      '/endpoints',
    );
  });

  it('is done up to the last step once there is a source and an endpoint', async () => {
    account({ sources: [source], endpoints: [endpoint] });
    renderIt();
    await vi.waitFor(() => {
      expect(steps().map(done)).toEqual([true, true, false]);
    });
  });

  it('cannot send a test event before there is a source, and says why', async () => {
    account({});
    renderIt();
    await screen.findByText('Nothing received yet');
    const button = screen.getByRole('button', { name: 'Send a test event' });
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(screen.getByText(/Create a source first/)).toBeTruthy();
  });

  it('sends the test event through the first source', async () => {
    account({ sources: [source], endpoints: [endpoint] });
    renderIt();
    await vi.waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Send a test event' }).hasAttribute('disabled'),
      ).toBe(false);
    });
    await userEvent.click(screen.getByRole('button', { name: 'Send a test event' }));
    const posts = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(posts.map(([url]) => url)).toEqual([`/api/v1/sources/${S1}/test-event`]);
    expect(
      await screen.findByText('Test event sent to 1 endpoint. See it under Events.'),
    ).toBeTruthy();
  });

  describe('the demo setup', () => {
    const calls = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(([, init]) => init?.method !== undefined && init.method !== 'GET')
        .map(([url, init]) => `${init?.method ?? ''} ${text(url)}`);
    const setUp = () => screen.getByRole('button', { name: 'Set up a demo for me' });

    it('creates what is missing, subscribes it and sends the first event', async () => {
      account({});
      renderIt();
      await userEvent.click(await screen.findByRole('button', { name: 'Set up a demo for me' }));
      expect(
        await screen.findByText('Test event sent to 1 endpoint. See it under Events.'),
      ).toBeTruthy();
      expect(calls()).toEqual([
        'POST /api/v1/sources',
        'POST /api/v1/endpoints',
        `PUT /api/v1/sources/${S1}/subscriptions/p1`,
        `POST /api/v1/sources/${S1}/test-event`,
      ]);
      const created = vi.mocked(fetch).mock.calls.find(([u]) => u === '/api/v1/endpoints');
      expect(JSON.parse(text(created?.[1]?.body))).toMatchObject({
        targetUrl: `${window.location.origin}/hooks/demo`,
      });
    });

    it('reuses a source the account has, and creates only the endpoint', async () => {
      account({ sources: [source] });
      renderIt();
      await vi.waitFor(() => {
        expect(steps().map(done)).toEqual([true, false, false]);
      });
      await userEvent.click(setUp());
      await screen.findByText(/Test event sent/);
      expect(calls()).toEqual([
        'POST /api/v1/endpoints',
        `PUT /api/v1/sources/${S1}/subscriptions/p1`,
        `POST /api/v1/sources/${S1}/test-event`,
      ]);
    });

    it('does not change a subscription the account already set up', async () => {
      account({ sources: [source], endpoints: [endpoint] });
      renderIt();
      await screen.findByText('Nothing received yet');
      expect(screen.queryByRole('button', { name: 'Set up a demo for me' })).toBeNull();
    });

    it('stops and says so when a step fails', async () => {
      account({});
      renderIt();
      const fetchMock = vi.mocked(fetch);
      const ok = fetchMock.getMockImplementation();
      fetchMock.mockImplementation((url, init) =>
        init?.method === 'POST' && text(url).endsWith('/endpoints')
          ? Promise.resolve(new Response('{"error":{"code":"INTERNAL"}}', { status: 500 }))
          : (ok?.(url, init) ?? json({})),
      );
      await userEvent.click(await screen.findByRole('button', { name: 'Set up a demo for me' }));
      expect(await screen.findByText(/Could not set up the demo/)).toBeTruthy();
      expect(calls()).toEqual(['POST /api/v1/sources', 'POST /api/v1/endpoints']);
    });
  });
});

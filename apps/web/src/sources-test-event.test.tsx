// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sources } from './Sources';
import { ToastProvider } from './toast';

// Built, not written out: a key-shaped literal trips the secret scanner even when it is made up.
const KEY = `whk_${'x'.repeat(16)}`;
const SOURCE = '00000000-0000-4000-8000-000000000001';
const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
const list = {
  items: [
    {
      id: SOURCE,
      name: 'qr-studio',
      ingestKey: KEY,
      signed: false,
      createdAt: '2026-12-04T10:00:00Z',
    },
    {
      id: 's2',
      name: 'stripe',
      ingestKey: 'whk_other',
      signed: true,
      createdAt: '2026-12-05T10:00:00Z',
    },
  ],
  nextCursor: null,
};
const answer = (deliveries: number) =>
  vi
    .mocked(fetch)
    .mockImplementation((_url, init) =>
      init?.method === 'POST' ? json({ eventId: 'e1', deliveries }) : json(list),
    );

beforeEach(() => {
  writeText.mockClear();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  vi.stubGlobal(
    'fetch',
    vi.fn(() => json(list)),
  );
});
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
        <Sources />
      </ToastProvider>
    </QueryClientProvider>,
  );
const card = async (name: string) => {
  const heading = await screen.findByRole('heading', { name });
  const article = heading.closest('article');
  if (article === null) throw new Error('no card');
  return within(article);
};
const posts = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'POST');

describe('Send test event', () => {
  it('posts to the source, and says where it went', async () => {
    answer(2);
    renderIt();
    await userEvent.click(
      (await card('qr-studio')).getByRole('button', { name: 'Send test event' }),
    );
    const [url] = posts()[0] ?? [];
    expect(url).toBe(`/api/v1/sources/${SOURCE}/test-event`);
    expect(
      await screen.findByText('Test event sent to 2 endpoints. See it under Events.'),
    ).toBeTruthy();
  });

  it('says so, with what to do, when no endpoint is subscribed to it', async () => {
    answer(0);
    renderIt();
    await userEvent.click(
      (await card('qr-studio')).getByRole('button', { name: 'Send test event' }),
    );
    expect(
      await screen.findByText(
        /stored, but no endpoint is subscribed to every event of this source/,
      ),
    ).toBeTruthy();
  });

  it('says one endpoint in the singular', async () => {
    answer(1);
    renderIt();
    await userEvent.click(
      (await card('qr-studio')).getByRole('button', { name: 'Send test event' }),
    );
    expect(
      await screen.findByText('Test event sent to 1 endpoint. See it under Events.'),
    ).toBeTruthy();
  });

  it('is on every source, signed or not', async () => {
    renderIt();
    expect((await card('stripe')).getByRole('button', { name: 'Send test event' })).toBeTruthy();
  });
});

describe('the example request', () => {
  it('shows a curl with the ingest URL masked, and copies it whole', async () => {
    renderIt();
    const qr = await card('qr-studio');
    await userEvent.click(qr.getByText('Send an event yourself'));
    const example = qr.getByTestId('example');
    expect(example.textContent).toContain(
      `curl -X POST ${window.location.origin}/api/v1/ingest/whk_`,
    );
    expect(example.textContent).not.toContain(KEY);
    await userEvent.click(qr.getByRole('button', { name: 'Copy example' }));
    expect(writeText).toHaveBeenCalledOnce();
    expect(writeText.mock.calls[0]?.[0]).toContain(`/api/v1/ingest/${KEY}`);
  });

  it('points a signed source at the docs, because a plain request would be refused', async () => {
    renderIt();
    const stripe = await card('stripe');
    await userEvent.click(stripe.getByText('Send an event yourself'));
    expect(stripe.getByRole('link', { name: /How to sign/ }).getAttribute('href')).toBe(
      '/docs/sending-events',
    );
    expect(stripe.queryByRole('button', { name: 'Copy example' })).toBeNull();
  });
});

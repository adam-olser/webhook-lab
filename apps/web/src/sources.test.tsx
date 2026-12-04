// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sources } from './Sources';

// Built, not written out: a key-shaped literal trips the secret scanner even when it is made up.
const KEY = `whk_${'x'.repeat(16)}`;
const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
const writeText = vi.fn(() => Promise.resolve());
const first = (els: HTMLElement[]): HTMLElement => {
  const [el] = els;
  if (!el) throw new Error('expected at least one element');
  return el;
};

beforeEach(() => {
  writeText.mockClear();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      json({
        items: [
          {
            id: 's1',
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
      }),
    ),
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
      <Sources />
    </QueryClientProvider>,
  );

describe('Sources', () => {
  it('shows the name, whether it is signed, and when it was created', async () => {
    renderIt();
    expect(await screen.findByText('qr-studio')).toBeTruthy();
    expect(screen.getByText('unsigned')).toBeTruthy();
    expect(screen.getByText('signed')).toBeTruthy();
    expect(screen.getByText(/Created 4 Dec 2026/)).toBeTruthy();
  });

  it('keeps the ingest key hidden until asked', async () => {
    renderIt();
    await screen.findByText('qr-studio');
    expect(document.body.textContent).not.toContain(KEY);
    await userEvent.click(first(screen.getAllByRole('button', { name: 'Reveal' })));
    expect(document.body.textContent).toContain(KEY);
    await userEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(document.body.textContent).not.toContain(KEY);
  });

  it('copies the full ingest URL even while the key is hidden', async () => {
    renderIt();
    await screen.findByText('qr-studio');
    await userEvent.click(first(screen.getAllByRole('button', { name: 'Copy ingest URL' })));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/api/v1/ingest/${KEY}`);
  });
});

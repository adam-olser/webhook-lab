// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventPane } from './EventPane';

const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      if (url.includes('/events/e1/deliveries'))
        return json({
          items: [
            {
              id: 'd1',
              eventId: 'e1',
              sourceId: 's1',
              endpointId: 'p1',
              status: 'succeeded',
              attemptCount: 1,
              attemptLimit: 8,
              nextAttemptAt: null,
              lastError: null,
              createdAt: '2026-01-01T12:00:00.000Z',
            },
          ],
          nextCursor: null,
        });
      if (url.includes('/deliveries/d1/attempts'))
        return json({
          items: [
            {
              attemptNumber: 1,
              trigger: 'auto',
              requestStartedAt: '2026-01-01T12:00:00.500Z',
              responseStatus: 200,
              responseBodyExcerpt: null,
              errorCategory: null,
              errorMessage: null,
              durationMs: 42,
            },
          ],
        });
      if (url.includes('/endpoints') || url.includes('/sources'))
        return json({ items: [], nextCursor: null });
      return json({
        id: 'e1',
        sourceId: 's1',
        eventType: 'order.created',
        externalEventId: 'ext-9',
        receivedAt: '2026-01-01T12:00:00.000Z',
        payload: { orderId: 'o_1' },
        headers: { 'user-agent': 'curl' },
        requestId: 'req-1',
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = (onClose = vi.fn()) => {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <EventPane id="e1" onClose={onClose} />
    </QueryClientProvider>,
  );
  return onClose;
};

describe('EventPane', () => {
  it('shows the event, its payload and the delivery timeline', async () => {
    open();
    expect(await screen.findByText('order.created')).toBeTruthy();
    expect(await screen.findByText('"orderId"')).toBeTruthy();
    expect(screen.getByText('"o_1"')).toBeTruthy();
    expect(await screen.findByText('Attempt 1 · 200')).toBeTruthy();
    expect(screen.getByText('Delivered')).toBeTruthy();
  });

  it('closes on Escape and on the close button', async () => {
    const onClose = open();
    await screen.findByText('order.created');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByLabelText('Close'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

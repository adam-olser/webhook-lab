// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CliApproval } from './CliApproval';
import { ToastProvider } from './toast';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The API as the dashboard sees it: a code is known (a device name) or not (404). */
function renderIt(known: Record<string, string> = { ABCD2345: 'adam-laptop' }) {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    // the server reads a code however it was typed
    const code = (new URL(url, 'http://x').searchParams.get('code') ?? '')
      .replace(/-/g, '')
      .toUpperCase();
    if (init?.method === 'POST') return Promise.resolve(new Response(null, { status: 204 }));
    const name = known[code];
    return Promise.resolve(
      name === undefined
        ? new Response('{"error":{"code":"NOT_FOUND"}}', { status: 404 })
        : new Response(JSON.stringify({ deviceName: name })),
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <CliApproval />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return fetchMock;
}
const enter = async (text: string) => {
  await userEvent.type(screen.getByLabelText('Code from the command line'), text);
  await userEvent.click(screen.getByRole('button', { name: 'Check code' }));
};

describe('CliApproval', () => {
  it('shows which device a code is for before anything is approved', async () => {
    const fetchMock = renderIt();
    await enter('abcd-2345');
    expect(await screen.findByText(/adam-laptop/)).toBeTruthy();
    expect(fetchMock.mock.calls.every(([, init]) => init?.method !== 'POST')).toBe(true);
  });

  it('approves the device after the person confirms, and says it is done', async () => {
    const fetchMock = renderIt();
    await enter('ABCD-2345');
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(await screen.findByText(/signed in/i)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/cli/approve',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ code: 'ABCD-2345' }) }),
    );
  });

  it('says so for a code that is not waiting, and offers no approval', async () => {
    renderIt();
    await enter('WXYZ-6789');
    expect(await screen.findByText(/No sign-in is waiting for that code/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });
});

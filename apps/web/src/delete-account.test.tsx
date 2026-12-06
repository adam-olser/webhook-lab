// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeleteAccount } from './DeleteAccount';
import { SignOutContext } from './session';
import { ToastProvider } from './toast';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderIt(status = 204) {
  const signOut = vi.fn();
  const fetchMock = vi.fn(() =>
    Promise.resolve(
      new Response(status === 204 ? null : JSON.stringify({ error: { code: 'FORBIDDEN' } }), {
        status,
      }),
    ),
  );
  vi.stubGlobal('fetch', fetchMock);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <SignOutContext.Provider value={signOut}>
          <DeleteAccount />
        </SignOutContext.Provider>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { signOut, fetchMock };
}
const button = () => screen.getByRole('button', { name: 'Delete my account' });
const type = (text: string) => userEvent.type(screen.getByLabelText(/Type .* to confirm/), text);

describe('DeleteAccount', () => {
  it('stays disabled until the phrase is typed exactly', async () => {
    const { fetchMock } = renderIt();
    expect(button().hasAttribute('disabled')).toBe(true);
    await type('delete my');
    expect(button().hasAttribute('disabled')).toBe(true);
    await type(' account');
    expect(button().hasAttribute('disabled')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('deletes through the API, then signs out', async () => {
    const { signOut, fetchMock } = renderIt();
    await type('delete my account');
    await userEvent.click(button());
    await vi.waitFor(() => {
      expect(signOut).toHaveBeenCalledTimes(1);
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/account/delete',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ confirm: 'delete my account' }),
      }),
    );
  });

  it('says so and stays signed in when the account cannot be deleted', async () => {
    const { signOut } = renderIt(403);
    await type('delete my account');
    await userEvent.click(button());
    expect(await screen.findByText(/Could not delete the account/)).toBeTruthy();
    expect(signOut).not.toHaveBeenCalled();
  });
});

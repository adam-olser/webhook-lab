// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminShell } from './Shell';

afterEach(cleanup);

const renderIt = (props: { account?: string; avatarUrl?: string } = {}) => {
  const onSignOut = vi.fn();
  render(
    <AdminShell page="Events" onSignOut={onSignOut} {...props}>
      <p>content</p>
    </AdminShell>,
  );
  return { onSignOut };
};
const top = () => screen.getByRole('banner');

describe('the top bar', () => {
  it('holds the live note, the public links and sign out, apart from the navigation rail', () => {
    const { onSignOut } = renderIt({ account: 'me@example.com' });
    const bar = within(top());
    expect(bar.getByText(/Live, every 3 s/)).toBeTruthy();
    expect(bar.getByRole('link', { name: 'Public page' }).getAttribute('href')).toBe('/');
    expect(bar.getByRole('link', { name: 'Docs' }).getAttribute('href')).toBe('/docs');
    expect(within(screen.getByRole('navigation', { name: 'Main' })).queryByText('Docs')).toBeNull();
    return userEvent.click(bar.getByRole('button', { name: 'Sign out' })).then(() => {
      expect(onSignOut).toHaveBeenCalledTimes(1);
    });
  });

  it('shows the profile picture and who is signed in', () => {
    renderIt({ account: 'me@example.com', avatarUrl: 'https://avatars.example/u/1?s=64' });
    const img = within(top()).getByRole('img', { name: 'me@example.com' });
    expect(img.getAttribute('src')).toBe('https://avatars.example/u/1?s=64');
    expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(within(top()).getByText('me@example.com')).toBeTruthy();
  });

  it('falls back to the first letter when there is no picture, or it does not load', () => {
    renderIt({ account: 'me@example.com' });
    expect(within(top()).getByText('M')).toBeTruthy();
    cleanup();
    renderIt({ account: 'zed@example.com', avatarUrl: 'https://avatars.example/broken' });
    fireEvent.error(within(top()).getByRole('img', { name: 'zed@example.com' }));
    expect(within(top()).getByText('Z')).toBeTruthy();
    expect(within(top()).queryByRole('img')).toBeNull();
  });

  it('has no account area when the server did not say who is signed in (a pasted key)', () => {
    renderIt();
    expect(within(top()).queryByRole('img')).toBeNull();
    expect(within(top()).getByRole('button', { name: 'Sign out' })).toBeTruthy();
  });
});

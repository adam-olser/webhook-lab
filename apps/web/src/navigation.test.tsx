// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Link, navigate, redirectLegacyHash, useRoute } from './navigation';

beforeEach(() => {
  window.history.replaceState(null, '', '/');
});
afterEach(cleanup);

function Where() {
  const route = useRoute();
  return <output>{JSON.stringify(route)}</output>;
}

describe('useRoute', () => {
  it('reads the address it was rendered at', () => {
    window.history.replaceState(null, '', '/sources');
    render(<Where />);
    expect(screen.getByRole('status').textContent).toBe('{"name":"app","page":"Sources"}');
  });

  it('follows navigate(), without a reload', () => {
    render(<Where />);
    act(() => {
      navigate('/deliveries');
    });
    expect(window.location.pathname).toBe('/deliveries');
    expect(screen.getByRole('status').textContent).toContain('"Deliveries"');
  });

  it('follows the back button', async () => {
    render(<Where />);
    act(() => {
      navigate('/settings/access');
      navigate('/endpoints');
    });
    const popped = new Promise((resolve) => {
      window.addEventListener('popstate', resolve, { once: true });
    });
    act(() => {
      window.history.back();
    });
    await act(async () => {
      await popped;
    });
    expect(screen.getByRole('status').textContent).toContain('"Access"');
  });

  it('can replace an entry instead of adding one', () => {
    const before = window.history.length;
    render(<Where />);
    act(() => {
      navigate('/settings/access', { replace: true });
    });
    expect(window.history.length).toBe(before);
    expect(window.location.pathname).toBe('/settings/access');
  });
});

describe('Link', () => {
  it('is a real link, and a plain click moves within the app', async () => {
    render(
      <>
        <Link href="/sources">Sources</Link>
        <Where />
      </>,
    );
    const link = screen.getByRole('link', { name: 'Sources' });
    expect(link.getAttribute('href')).toBe('/sources');
    await userEvent.click(link);
    expect(window.location.pathname).toBe('/sources');
    expect(screen.getByRole('status').textContent).toContain('"Sources"');
  });

  it.each([
    ['ctrl', { ctrlKey: true }],
    ['meta', { metaKey: true }],
    ['shift', { shiftKey: true }],
    ['alt', { altKey: true }],
    ['the middle button', { button: 1 }],
  ])('leaves a click with %s to the browser (new tab, new window)', (_name, init) => {
    render(
      // The wrapper stops jsdom from really navigating, after Link has had its say.
      <div
        onClick={(e) => {
          expect(e.defaultPrevented).toBe(false);
          e.preventDefault();
        }}
      >
        <Link href="/sources">Sources</Link>
      </div>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Sources' }), init);
    expect(window.location.pathname).toBe('/');
  });

  it('marks the page you are on', () => {
    window.history.replaceState(null, '', '/events');
    render(
      <>
        <Link href="/events" current>
          Events
        </Link>
        <Link href="/sources">Sources</Link>
      </>,
    );
    expect(screen.getByRole('link', { name: 'Events' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Sources' }).getAttribute('aria-current')).toBeNull();
  });
});

describe('redirectLegacyHash', () => {
  it('turns #/admin into /events and #/showcase into /, keeping the query', () => {
    window.history.replaceState(null, '', '/?login=denied#/admin');
    redirectLegacyHash();
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(
      '/events?login=denied',
    );
    window.history.replaceState(null, '', '/#/showcase');
    redirectLegacyHash();
    expect(window.location.pathname + window.location.hash).toBe('/');
  });

  it('does nothing for any other address', () => {
    window.history.replaceState(null, '', '/sources#top');
    redirectLegacyHash();
    expect(window.location.pathname + window.location.hash).toBe('/sources#top');
  });
});

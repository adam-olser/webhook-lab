import { useSyncExternalStore, type ComponentProps } from 'react';
import { legacyHashTarget, parseRoute, type Route } from './router';

const CHANGED = 'webhook-lab:navigate';

/** Moves within the app without a page load, and tells everything that reads the address. */
export function navigate(href: string, options: { replace?: boolean } = {}): void {
  if (options.replace) window.history.replaceState(null, '', href);
  else window.history.pushState(null, '', href);
  window.dispatchEvent(new Event(CHANGED));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('popstate', onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener('popstate', onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}

const here = () => window.location.pathname + window.location.search;

export function useRoute(): Route {
  return parseRoute(useSyncExternalStore(subscribe, here).split('?')[0] ?? '/');
}

/** The query string of the address, `''` or starting with `?`. */
export function useSearch(): string {
  const at = useSyncExternalStore(subscribe, here);
  const i = at.indexOf('?');
  return i === -1 ? '' : at.slice(i);
}

/**
 * A real link: it has an address, opens in a new tab on a modified click, and moves within the app
 * on a plain one.
 */
export function Link({
  href,
  current,
  onClick,
  ...rest
}: ComponentProps<'a'> & { href: string; current?: boolean }) {
  return (
    <a
      {...rest}
      href={href}
      aria-current={current === true ? 'page' : undefined}
      onClick={(e) => {
        onClick?.(e);
        const plain = e.button === 0 && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);
        const own = rest.target === undefined || rest.target === '_self';
        if (e.defaultPrevented || !plain || !own) return;
        e.preventDefault();
        navigate(href);
      }}
    />
  );
}

/** Old `#/admin` and `#/showcase` bookmarks, once, before the first render. */
export function redirectLegacyHash(): void {
  const target = legacyHashTarget(window.location.hash);
  if (target !== undefined) window.history.replaceState(null, '', target + window.location.search);
}

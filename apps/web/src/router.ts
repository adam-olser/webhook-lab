/**
 * The addresses of the app, as plain data, flat like Sentry's: `/` is the public showcase,
 * `/events`, `/deliveries`, `/sources` and `/endpoints` are the dashboard pages, `/settings/access`
 * holds sign-in sessions and keys, and an event has a page of its own at `/events/:id`. Docs are
 * static pages the server answers itself, so they are not routes here.
 */

export const PAGES = ['Events', 'Deliveries', 'Sources', 'Endpoints', 'Access'] as const;
export type Page = (typeof PAGES)[number];

export type Route =
  | { readonly name: 'showcase' }
  | { readonly name: 'app'; readonly page: Page; readonly eventId?: string }
  | { readonly name: 'not-found' };

const SLUG: Record<Page, string> = {
  Events: 'events',
  Deliveries: 'deliveries',
  Sources: 'sources',
  Endpoints: 'endpoints',
  Access: 'settings/access',
};
const NOT_FOUND: Route = { name: 'not-found' };

const decode = (segment: string): string | undefined => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
};

export function parseRoute(pathname: string): Route {
  const segments = pathname.split('/').filter((s) => s !== '');
  const [first, second, ...rest] = segments;
  if (first === undefined) return { name: 'showcase' };
  if (first === 'settings') {
    const here = rest.length === 0 && (second === undefined || second === 'access');
    return here ? { name: 'app', page: 'Access' } : NOT_FOUND;
  }
  const page = PAGES.find((p) => SLUG[p] === first);
  if (page === undefined || rest.length > 0) return NOT_FOUND;
  if (second === undefined) return { name: 'app', page };
  if (page !== 'Events') return NOT_FOUND;
  const eventId = decode(second);
  return eventId === undefined || eventId === '' ? NOT_FOUND : { name: 'app', page, eventId };
}

export function routeHref(route: Route): string {
  switch (route.name) {
    case 'showcase':
      return '/';
    case 'not-found':
      return '/';
    case 'app': {
      const base = `/${SLUG[route.page]}`;
      return route.eventId === undefined ? base : `${base}/${encodeURIComponent(route.eventId)}`;
    }
  }
}

/** Where an old `#/admin` or `#/showcase` bookmark now lives. Anything else is not ours. */
export function legacyHashTarget(hash: string): string | undefined {
  if (hash === '#/admin') return '/events';
  if (hash === '#/showcase') return '/';
  return undefined;
}

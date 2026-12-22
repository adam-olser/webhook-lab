import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { legacyHashTarget, PAGES, parseRoute, routeHref, type Route } from './router';

describe('parseRoute', () => {
  it.each([
    ['/', { name: 'showcase' }],
    ['/events', { name: 'app', page: 'Events' }],
    ['/events/', { name: 'app', page: 'Events' }],
    ['/deliveries', { name: 'app', page: 'Deliveries' }],
    ['/sources', { name: 'app', page: 'Sources' }],
    ['/endpoints', { name: 'app', page: 'Endpoints' }],
    ['/settings/access', { name: 'app', page: 'Access' }],
    ['/settings/access/', { name: 'app', page: 'Access' }],
    ['/settings', { name: 'app', page: 'Access' }],
    ['/events/abc-123', { name: 'app', page: 'Events', eventId: 'abc-123' }],
    ['/events/abc-123/', { name: 'app', page: 'Events', eventId: 'abc-123' }],
  ] satisfies [string, Route][])('reads %s', (path, route) => {
    expect(parseRoute(path)).toEqual(route);
  });

  it.each([
    '/nope',
    '/app',
    '/app/events',
    '/sources/123', // only events have a page of their own, for now
    '/deliveries/123',
    '/events/a/b',
    '/settings/other',
    '/settings/access/x',
    '/docs',
  ])('says %s is not a page of the app', (path) => {
    expect(parseRoute(path)).toEqual({ name: 'not-found' });
  });

  it('decodes an event id', () => {
    expect(parseRoute('/events/a%20b')).toMatchObject({ eventId: 'a b' });
  });

  it('does not throw on a malformed escape', () => {
    expect(parseRoute('/events/%E0%A4%A')).toEqual({ name: 'not-found' });
  });
});

describe('routeHref', () => {
  it('writes the address of every page', () => {
    expect(PAGES.map((page) => routeHref({ name: 'app', page }))).toEqual([
      '/events',
      '/deliveries',
      '/sources',
      '/endpoints',
      '/settings/access',
    ]);
    expect(routeHref({ name: 'showcase' })).toBe('/');
    expect(routeHref({ name: 'app', page: 'Events', eventId: 'x y' })).toBe('/events/x%20y');
  });

  it('reads back what it writes, for any page and any event id', async () => {
    const route = fc.oneof(
      fc.constant<Route>({ name: 'showcase' }),
      fc.record({
        name: fc.constant('app' as const),
        page: fc.constantFrom(...PAGES),
      }),
      fc.record({
        name: fc.constant('app' as const),
        page: fc.constant('Events' as const),
        eventId: fc.string({ minLength: 1, maxLength: 40 }),
      }),
    );
    await fc.assert(
      fc.property(route, (r) => {
        expect(parseRoute(routeHref(r))).toEqual(r);
      }),
    );
  });
});

describe('legacyHashTarget', () => {
  it('maps the old hash addresses to the new paths', () => {
    expect(legacyHashTarget('#/admin')).toBe('/events');
    expect(legacyHashTarget('#/showcase')).toBe('/');
  });

  it('leaves everything else alone', () => {
    for (const hash of ['', '#', '#/other', '#/admin/x', '#section'])
      expect(legacyHashTarget(hash)).toBeUndefined();
  });
});

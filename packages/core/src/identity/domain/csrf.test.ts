import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { hasCsrfHeader, isSameOrigin } from './csrf';

const PUBLIC = 'https://lab.example.org';

describe('isSameOrigin', () => {
  it('accepts the exact origin, whatever path the public url carries', () => {
    expect(isSameOrigin(PUBLIC, PUBLIC)).toBe(true);
    expect(isSameOrigin(PUBLIC, 'https://lab.example.org/')).toBe(true);
    expect(isSameOrigin(PUBLIC, 'https://lab.example.org/some/path')).toBe(true);
  });

  it.each([
    ['another scheme', 'http://lab.example.org'],
    ['another host', 'https://evil.example.org'],
    ['a subdomain', 'https://x.lab.example.org'],
    ['a parent domain', 'https://example.org'],
    ['another port', 'https://lab.example.org:8443'],
    ['a lookalike prefix', 'https://lab.example.org.evil.test'],
    ['a path on the origin header', 'https://lab.example.org/x'],
    ['the literal null of a sandboxed frame', 'null'],
    ['an empty header', ''],
    ['garbage', 'not a url'],
  ])('refuses %s', (_name, origin) => {
    expect(isSameOrigin(origin, PUBLIC)).toBe(false);
  });

  it('refuses a missing header', () => {
    expect(isSameOrigin(undefined, PUBLIC)).toBe(false);
  });

  it('refuses everything, without throwing, when the public url is not a url', () => {
    expect(isSameOrigin(PUBLIC, 'nope')).toBe(false);
  });

  it('never accepts an origin other than the configured one', async () => {
    await fc.assert(
      fc.property(fc.webUrl(), (url) => {
        fc.pre(new URL(url).origin !== PUBLIC);
        expect(isSameOrigin(url, PUBLIC)).toBe(false);
      }),
    );
  });
});

describe('hasCsrfHeader', () => {
  it('wants exactly the dashboard value', () => {
    expect(hasCsrfHeader('webhook-lab')).toBe(true);
    for (const v of [undefined, '', 'XMLHttpRequest', 'WEBHOOK-LAB', 'webhook-lab ', 'true'])
      expect(hasCsrfHeader(v)).toBe(false);
  });
});

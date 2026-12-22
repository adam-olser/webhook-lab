import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isBlockedIp } from './ip-policy';

describe('isBlockedIp', () => {
  it.each([
    '127.0.0.1',
    '127.255.255.254',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '0.1.2.3',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:a00:1',
    '::ffff:169.254.169.254',
  ])('blocks %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '172.32.0.1',
    '100.63.255.255',
    '2606:4700:4700::1111',
    '::ffff:8.8.8.8',
  ])('allows public %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(false);
  });

  it('blocks every address in 10.0.0.0/8 and 127.0.0.0/8 (property)', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 255 }),
        fc.integer({ min: 0, max: 255 }),
        fc.integer({ min: 0, max: 255 }),
        (a, b, c) => {
          expect(isBlockedIp(`10.${String(a)}.${String(b)}.${String(c)}`)).toBe(true);
          expect(isBlockedIp(`127.${String(a)}.${String(b)}.${String(c)}`)).toBe(true);
          expect(isBlockedIp(`::ffff:10.${String(a)}.${String(b)}.${String(c)}`)).toBe(true);
        },
      ),
    );
  });

  it('treats a non-IP string as not blocked (hostnames are resolved elsewhere)', () => {
    expect(isBlockedIp('example.com')).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { parseTargetUrl } from './target-url';

describe('parseTargetUrl', () => {
  it('accepts a public https URL', () => {
    expect(parseTargetUrl('https://example.com/hook?a=1', { allowPrivate: false })).toEqual({
      ok: true,
      url: 'https://example.com/hook?a=1',
    });
  });
  it.each([
    ['ftp://example.com/', 'scheme'],
    ['https://user:pw@example.com/', 'credentials'],
    ['http://127.0.0.1/', 'blocked_ip'],
    ['http://[::1]/', 'blocked_ip'],
    ['http://[::ffff:7f00:1]/', 'blocked_ip'],
    ['http://169.254.169.254/latest/meta-data', 'blocked_ip'],
    ['http://2130706433/', 'blocked_ip'],
    ['http://0x7f.1/', 'blocked_ip'],
    ['not a url', 'invalid'],
  ])('rejects %s (%s)', (input, reason) => {
    expect(parseTargetUrl(input, { allowPrivate: false })).toEqual({ ok: false, reason });
  });
  it('allows private literals when explicitly permitted (dev only)', () => {
    expect(parseTargetUrl('http://127.0.0.1:8080/x', { allowPrivate: true }).ok).toBe(true);
  });
});

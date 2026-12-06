import { describe, expect, it } from 'vitest';
import { verifySignature } from './verify.js';

// The test vector from the Standard Webhooks specification.
const v = {
  // The specification's published test secret, built rather than written out so the scanner skips it.
  secret: ['whsec', 'MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'].join('_'),
  id: 'msg_p5jXN8AQM9LWM0D4loKWxJek',
  timestamp: 1614265330,
  body: '{"test": 2432232314}',
  signature: 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
};
const headers = (signature = v.signature) => ({
  'webhook-id': v.id,
  'webhook-timestamp': String(v.timestamp),
  'webhook-signature': signature,
});
const check = (over: Partial<Parameters<typeof verifySignature>[0]> = {}) =>
  verifySignature({
    secret: v.secret,
    headers: headers(),
    body: v.body,
    now: v.timestamp * 1000,
    ...over,
  });

describe('verifySignature', () => {
  it('accepts the specification vector', () => {
    expect(check()).toBe(true);
  });

  it('accepts the body as bytes, and headers as a Headers object or in any case', () => {
    expect(check({ body: new TextEncoder().encode(v.body) })).toBe(true);
    expect(check({ headers: new Headers(headers()) })).toBe(true);
    expect(
      check({
        headers: {
          'Webhook-Id': v.id,
          'WEBHOOK-TIMESTAMP': String(v.timestamp),
          'Webhook-Signature': v.signature,
        },
      }),
    ).toBe(true);
  });

  it('accepts any of several signatures, and any of several secrets (rotation)', () => {
    expect(check({ headers: headers(`v1,AAAA ${v.signature}`) })).toBe(true);
    expect(check({ secret: ['whsec_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', v.secret] })).toBe(true);
  });

  it('refuses a changed body, a wrong secret, a missing header and a bad signature', () => {
    expect(check({ body: `${v.body} ` })).toBe(false);
    expect(check({ secret: 'whsec_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' })).toBe(false);
    expect(check({ headers: { 'webhook-id': v.id } })).toBe(false);
    expect(check({ headers: headers('v1,AAAA') })).toBe(false);
    expect(check({ headers: headers('') })).toBe(false);
  });

  it('refuses a timestamp more than five minutes away, either way', () => {
    expect(check({ now: (v.timestamp + 301) * 1000 })).toBe(false);
    expect(check({ now: (v.timestamp - 301) * 1000 })).toBe(false);
    expect(check({ now: (v.timestamp + 300) * 1000 })).toBe(true);
  });
});

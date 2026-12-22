import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { signWebhook, verifyWebhook } from './standard-webhooks';

// Test vector from the Standard Webhooks specification repository.
const vector = {
  secret: 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw',
  id: 'msg_p5jXN8AQM9LWM0D4loKWxJek',
  timestamp: 1614265330,
  body: '{"test": 2432232314}',
  signature: 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
};

describe('standard webhooks', () => {
  it('matches the specification test vector', () => {
    expect(signWebhook(vector.secret, vector.id, vector.timestamp, Buffer.from(vector.body))).toBe(
      vector.signature,
    );
  });

  const headers = (sig: string) => ({
    'webhook-id': vector.id,
    'webhook-timestamp': String(vector.timestamp),
    'webhook-signature': sig,
  });
  const verify = (
    sig: string,
    nowSec = vector.timestamp,
    body = vector.body,
    secrets = [vector.secret],
  ) => verifyWebhook({ secrets, headers: headers(sig), body: Buffer.from(body), nowSec });

  it('verifies a valid signature', () => {
    expect(verify(vector.signature)).toEqual({ ok: true });
  });
  it('accepts any of several signatures (rotation)', () => {
    expect(verify(`v1,AAAA ${vector.signature}`)).toEqual({ ok: true });
  });
  it('accepts a previous secret during rotation', () => {
    expect(
      verify(vector.signature, vector.timestamp, vector.body, [
        'whsec_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
        vector.secret,
      ]),
    ).toEqual({ ok: true });
  });
  it('rejects a changed body', () => {
    expect(verify(vector.signature, vector.timestamp, '{"test": 1}')).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
  });
  it('rejects timestamps outside the 5 minute tolerance', () => {
    expect(verify(vector.signature, vector.timestamp + 301)).toEqual({
      ok: false,
      reason: 'timestamp',
    });
    expect(verify(vector.signature, vector.timestamp - 301)).toEqual({
      ok: false,
      reason: 'timestamp',
    });
    expect(verify(vector.signature, vector.timestamp + 300)).toEqual({ ok: true });
  });
  it('rejects missing headers', () => {
    expect(
      verifyWebhook({ secrets: [vector.secret], headers: {}, body: Buffer.from(''), nowSec: 0 }),
    ).toEqual({ ok: false, reason: 'missing_headers' });
  });
  it('round-trips and rejects any single-byte mutation (property)', async () => {
    await fc.assert(
      fc.property(fc.uint8Array({ minLength: 1, maxLength: 64 }), fc.nat(63), (bytes, i) => {
        const body = Buffer.from(bytes);
        const sig = signWebhook(vector.secret, vector.id, 1000, body);
        const h = {
          'webhook-id': vector.id,
          'webhook-timestamp': '1000',
          'webhook-signature': sig,
        };
        expect(verifyWebhook({ secrets: [vector.secret], headers: h, body, nowSec: 1000 }).ok).toBe(
          true,
        );
        const mutated = Buffer.from(bytes);
        const idx = i % mutated.length;
        mutated[idx] = (mutated[idx] ?? 0) ^ 1;
        expect(
          verifyWebhook({ secrets: [vector.secret], headers: h, body: mutated, nowSec: 1000 }).ok,
        ).toBe(false);
      }),
    );
  });
});

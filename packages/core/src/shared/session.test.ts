import * as fc from 'fast-check';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  formatOauthCookie,
  generateOauthState,
  generatePkce,
  generateSessionToken,
  hashSessionToken,
  parseOauthCookie,
  pkceChallenge,
} from './session';

const B64URL = /^[A-Za-z0-9_-]+$/;

describe('session tokens', () => {
  it('are 256 bits of base64url, unique, and hashed with SHA-256', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const { token, hash } = generateSessionToken();
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
      expect(hash).toBe(hashSessionToken(token));
      expect(hash).not.toContain(token);
      seen.add(token);
    }
    expect(seen.size).toBe(200);
  });

  it('hashes with plain SHA-256 (the token has full entropy, so no pepper is needed)', () => {
    expect(hashSessionToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(hashSessionToken('abc')).toBe(createHash('sha256').update('abc').digest('hex'));
  });
});

describe('PKCE', () => {
  it('matches the RFC 7636 appendix B test vector', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('makes a verifier of 43 to 128 base64url characters whose S256 is the challenge', () => {
    for (let i = 0; i < 50; i++) {
      const { verifier, challenge } = generatePkce();
      expect(verifier.length).toBeGreaterThanOrEqual(43);
      expect(verifier.length).toBeLessThanOrEqual(128);
      expect(verifier).toMatch(B64URL);
      expect(challenge).toBe(pkceChallenge(verifier));
      expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(challenge).not.toBe(verifier);
    }
  });
});

describe('oauth state and its cookie', () => {
  it('is 32 random bytes, base64url', () => {
    const states = new Set(Array.from({ length: 100 }, generateOauthState));
    expect(states.size).toBe(100);
    for (const s of states) expect(s).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('round-trips state and verifier through one cookie value', () => {
    const { verifier } = generatePkce();
    const state = generateOauthState();
    expect(parseOauthCookie(formatOauthCookie(state, verifier))).toEqual({ state, verifier });
  });

  it.each([
    ['no separator', 'abc'],
    ['two separators', 'a.b.c'],
    ['an empty state', '.abc'],
    ['an empty verifier', 'abc.'],
    ['a character outside base64url', 'ab c.def'],
    ['empty', ''],
  ])('rejects %s', (_name, value) => {
    expect(parseOauthCookie(value)).toBeUndefined();
  });

  it('never accepts a value with other than exactly two base64url parts', async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 120 }), (value) => {
        const parsed = parseOauthCookie(value);
        expect(
          parsed === undefined ||
            (B64URL.test(parsed.state) &&
              B64URL.test(parsed.verifier) &&
              `${parsed.state}.${parsed.verifier}` === value),
        ).toBe(true);
      }),
    );
  });
});

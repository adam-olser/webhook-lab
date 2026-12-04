import { createHash, randomBytes } from 'node:crypto';

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** 256 random bits. Only the hash is stored, so a database leak does not leak sessions. */
export function generateSessionToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashSessionToken(token) };
}

/** Plain SHA-256: the token has full entropy, so a pepper or a slow hash would add nothing. */
export const hashSessionToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

/** RFC 7636 S256: base64url(SHA-256(verifier)). */
export const pkceChallenge = (verifier: string): string =>
  createHash('sha256').update(verifier).digest('base64url');

export function generatePkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: pkceChallenge(verifier) };
}

export const generateOauthState = (): string => randomBytes(32).toString('base64url');

/** One short-lived cookie carries both values; base64url has no dot, so the split is unambiguous. */
export const formatOauthCookie = (state: string, verifier: string): string =>
  `${state}.${verifier}`;

export function parseOauthCookie(value: string): { state: string; verifier: string } | undefined {
  const parts = value.split('.');
  const [state, verifier] = parts;
  if (parts.length !== 2 || !state || !verifier) return undefined;
  if (!BASE64URL.test(state) || !BASE64URL.test(verifier)) return undefined;
  return { state, verifier };
}

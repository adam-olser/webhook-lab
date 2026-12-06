import { randomInt, randomBytes } from 'node:crypto';
import { hashSessionToken } from './session';

/** No 0, 1, I or O: a code read off a screen and typed by hand must not be misread. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LENGTH = 8;

/**
 * A device login (RFC 8628 shaped): a secret the device polls with, stored only as its hash, and a
 * short code the person types into the dashboard while signed in. 8 characters of 32 are 40 bits,
 * enough for a code that lives ten minutes and can only be tried by a signed-in person.
 */
export function generateDeviceCode(): { deviceCode: string; deviceHash: string; userCode: string } {
  const deviceCode = randomBytes(32).toString('base64url');
  const userCode = Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join(
    '',
  );
  return { deviceCode, deviceHash: hashSessionToken(deviceCode), userCode };
}

export const formatUserCode = (code: string): string => `${code.slice(0, 4)}-${code.slice(4)}`;

/** What a person typed, as the stored code; `undefined` when it cannot be one. */
export function normalizeUserCode(typed: string): string | undefined {
  const code = typed.replace(/[\s-]/g, '').toUpperCase();
  return new RegExp(`^[${ALPHABET}]{${String(LENGTH)}}$`).test(code) ? code : undefined;
}

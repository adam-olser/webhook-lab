import { createHmac } from 'node:crypto';
import { safeEqual } from './crypto';

const TOLERANCE_SEC = 300;

function key(secret: string): Buffer {
  return Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64');
}

/** `v1,<base64 HMAC-SHA256 of "<id>.<timestamp>.<body>">` (Standard Webhooks). */
export function signWebhook(
  secret: string,
  id: string,
  timestampSec: number,
  body: Buffer,
): string {
  const mac = createHmac('sha256', key(secret));
  mac.update(`${id}.${String(timestampSec)}.`);
  mac.update(body);
  return `v1,${mac.digest('base64')}`;
}

export type VerifyResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'missing_headers' | 'timestamp' | 'bad_signature' };

/** Accepts any signature in the header against any secret (rotation); 5 minute tolerance. */
export function verifyWebhook(input: {
  readonly secrets: readonly string[];
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly body: Buffer;
  readonly nowSec: number;
}): VerifyResult {
  const id = input.headers['webhook-id'];
  const ts = input.headers['webhook-timestamp'];
  const sigHeader = input.headers['webhook-signature'];
  if (!id || !ts || !sigHeader) return { ok: false, reason: 'missing_headers' };
  const timestamp = Number(ts);
  if (!Number.isInteger(timestamp) || Math.abs(input.nowSec - timestamp) > TOLERANCE_SEC) {
    return { ok: false, reason: 'timestamp' };
  }
  const given = sigHeader.split(' ');
  for (const secret of input.secrets) {
    const expected = signWebhook(secret, id, timestamp, input.body);
    if (given.some((g) => safeEqual(g, expected))) return { ok: true };
  }
  return { ok: false, reason: 'bad_signature' };
}

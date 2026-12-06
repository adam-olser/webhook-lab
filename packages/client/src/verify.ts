import { createHmac, timingSafeEqual } from 'node:crypto';

const TOLERANCE_SEC = 300;
type HeaderBag = Headers | Readonly<Record<string, string | readonly string[] | undefined>>;

function header(headers: HeaderBag, name: string): string | undefined {
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  for (const [k, v] of Object.entries(headers))
    if (k.toLowerCase() === name) return typeof v === 'string' ? v : v?.[0];
  return undefined;
}

/**
 * Whether a delivery really came from Webhook Lab (the Standard Webhooks check): the signature
 * matches the secret over the exact body, and the timestamp is within five minutes. Pass the body
 * as it arrived, before any JSON parsing. Pass several secrets while one is being rotated.
 */
export function verifySignature(input: {
  secret: string | readonly string[];
  headers: HeaderBag;
  body: string | Uint8Array;
  /** Milliseconds since the epoch; for tests. */
  now?: number;
}): boolean {
  const id = header(input.headers, 'webhook-id');
  const timestamp = header(input.headers, 'webhook-timestamp');
  const signatures = header(input.headers, 'webhook-signature');
  if (!id || !timestamp || !signatures) return false;
  const seconds = Number(timestamp);
  const nowSec = Math.floor((input.now ?? Date.now()) / 1000);
  if (!Number.isInteger(seconds) || Math.abs(nowSec - seconds) > TOLERANCE_SEC) return false;

  const body = typeof input.body === 'string' ? Buffer.from(input.body) : input.body;
  const given = signatures.split(' ').map((s) => Buffer.from(s));
  for (const secret of [input.secret].flat()) {
    const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64');
    const mac = createHmac('sha256', key).update(`${id}.${timestamp}.`).update(body);
    const expected = Buffer.from(`v1,${mac.digest('base64')}`);
    if (given.some((g) => g.length === expected.length && timingSafeEqual(g, expected)))
      return true;
  }
  return false;
}

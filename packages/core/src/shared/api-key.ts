import { createHmac, randomBytes } from 'node:crypto';

/** `whk_<prefix>_<secret>`: lookup by prefix, compare a keyed hash of the secret. */
export function hashApiKeySecret(secret: string, pepper: string): string {
  return createHmac('sha256', pepper).update(secret).digest('hex');
}

export function generateApiKey(pepper: string): { key: string; prefix: string; hash: string } {
  const prefix = randomBytes(5).toString('hex');
  const secret = randomBytes(24).toString('base64url');
  return { key: `whk_${prefix}_${secret}`, prefix, hash: hashApiKeySecret(secret, pepper) };
}

export function parseApiKey(key: string): { prefix: string; secret: string } | undefined {
  const m = /^whk_([0-9a-f]{10})_([A-Za-z0-9_-]{16,})$/.exec(key);
  return m?.[1] && m[2] ? { prefix: m[1], secret: m[2] } : undefined;
}

export const generateIngestKey = (): string => randomBytes(24).toString('base64url');
export const generateWebhookSecret = (): string => `whsec_${randomBytes(32).toString('base64')}`;

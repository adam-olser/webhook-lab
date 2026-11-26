import { describe, expect, it } from 'vitest';
import {
  generateApiKey,
  generateIngestKey,
  generateWebhookSecret,
  hashApiKeySecret,
  parseApiKey,
} from './api-key';

const pepper = 'p'.repeat(32);

describe('api keys', () => {
  it('generates a key that parses back to its prefix and a verifiable hash', () => {
    const k = generateApiKey(pepper);
    const parsed = parseApiKey(k.key);
    expect(parsed?.prefix).toBe(k.prefix);
    expect(hashApiKeySecret(parsed?.secret ?? '', pepper)).toBe(k.hash);
  });
  it('hashes differently under a different pepper', () => {
    const k = generateApiKey(pepper);
    expect(hashApiKeySecret(parseApiKey(k.key)?.secret ?? '', 'q'.repeat(32))).not.toBe(k.hash);
  });
  it.each(['', 'nope', 'whk_only', 'abc_def_ghi'])('rejects malformed key %j', (s) => {
    expect(parseApiKey(s)).toBeUndefined();
  });
  it('generates unique ingest keys and whsec_ secrets of 32 bytes', () => {
    expect(generateIngestKey()).not.toBe(generateIngestKey());
    const s = generateWebhookSecret();
    expect(s.startsWith('whsec_')).toBe(true);
    expect(Buffer.from(s.slice(6), 'base64')).toHaveLength(32);
  });
});

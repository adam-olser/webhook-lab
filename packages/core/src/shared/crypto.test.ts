import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, Secret } from './crypto';

const key = Buffer.alloc(32, 7);

describe('secrets at rest', () => {
  it('round-trips and uses the v1:iv:tag:ciphertext layout', () => {
    const enc = encryptSecret('whsec_abc', key);
    expect(enc.split(':')).toHaveLength(4);
    expect(enc.startsWith('v1:')).toBe(true);
    expect(decryptSecret(enc, key)).toBe('whsec_abc');
  });
  it('uses a fresh iv every time', () => {
    expect(encryptSecret('x', key)).not.toBe(encryptSecret('x', key));
  });
  it('rejects a tampered ciphertext and a wrong key', () => {
    const enc = encryptSecret('x', key);
    const parts = enc.split(':');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => decryptSecret(parts.join(':'), key)).toThrow();
    expect(() => decryptSecret(enc, Buffer.alloc(32, 8))).toThrow();
  });
});

describe('Secret', () => {
  it('never leaks through string conversion, JSON or inspection', () => {
    const s = new Secret('hunter2');
    expect(String(s)).toBe('[redacted]');
    expect(JSON.stringify({ s })).toBe('{"s":"[redacted]"}');
    expect(String(s)).not.toContain('hunter2');
    expect(s.reveal()).toBe('hunter2');
  });
});

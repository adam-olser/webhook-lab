import { describe, expect, it } from 'vitest';
import { hashSessionToken } from './session';
import { formatUserCode, generateDeviceCode, normalizeUserCode } from './device-code';

describe('generateDeviceCode', () => {
  it('makes a secret for the device, its hash, and a short code for the person', () => {
    const c = generateDeviceCode();
    expect(c.deviceCode.length).toBeGreaterThanOrEqual(43); // 256 bits
    expect(c.deviceHash).toBe(hashSessionToken(c.deviceCode));
    expect(c.userCode).toMatch(/^[A-HJ-NP-Z2-9]{8}$/); // no 0, 1, I or O to misread
  });

  it('does not repeat', () => {
    const codes = new Set(Array.from({ length: 500 }, () => generateDeviceCode().userCode));
    expect(codes.size).toBe(500);
  });
});

describe('user codes', () => {
  it('are shown in two groups of four', () => {
    expect(formatUserCode('ABCD2345')).toBe('ABCD-2345');
  });

  it('are read back however a person types them', () => {
    for (const typed of ['abcd-2345', ' ABCD 2345 ', 'abcd2345', 'AB-CD-23-45'])
      expect(normalizeUserCode(typed)).toBe('ABCD2345');
  });

  it('are refused when they cannot be a code', () => {
    for (const typed of ['', 'ABCD', 'ABCD-23456', 'ABCD-234O', 'ABCD-234!']) {
      expect(normalizeUserCode(typed)).toBeUndefined();
    }
  });
});

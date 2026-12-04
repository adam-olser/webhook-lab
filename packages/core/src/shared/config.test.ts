import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

const base = {
  DATABASE_URL: 'postgres://u:p@localhost/db',
  REDIS_URL: 'redis://localhost:6379',
  API_KEY_HASH_SECRET: 'x'.repeat(32),
  ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};

describe('loadConfig', () => {
  it('applies the documented defaults', () => {
    const c = loadConfig(base);
    expect(c.DELIVERY_MAX_ATTEMPTS).toBe(8);
    expect(c.RETRY_BASE_MS).toBe(30_000);
    expect(c.ALLOW_PRIVATE_DESTINATIONS).toBe(false);
  });

  it('reads PUBLIC_SOURCE_IDS as a list of source ids, empty by default', () => {
    const a = '0190a5e0-0000-7000-8000-000000000001';
    const b = '0190a5e0-0000-7000-8000-000000000002';
    expect(loadConfig(base).PUBLIC_SOURCE_IDS).toEqual([]);
    expect(loadConfig({ ...base, PUBLIC_SOURCE_IDS: `${a}, ${b}` }).PUBLIC_SOURCE_IDS).toEqual([
      a,
      b,
    ]);
    expect(() => loadConfig({ ...base, PUBLIC_SOURCE_IDS: 'not-a-uuid' })).toThrow();
  });

  it('reads TRUST_PROXY (default off) and WEB_DIST_DIR (default unset)', () => {
    const c = loadConfig(base);
    expect(c.TRUST_PROXY).toBe(false);
    expect(c.WEB_DIST_DIR).toBeUndefined();
    const on = loadConfig({ ...base, TRUST_PROXY: 'true', WEB_DIST_DIR: '/app/apps/web/dist' });
    expect(on.TRUST_PROXY).toBe(true);
    expect(on.WEB_DIST_DIR).toBe('/app/apps/web/dist');
  });

  it('rejects an encryption key that is not 32 bytes', () => {
    expect(() => loadConfig({ ...base, ENCRYPTION_KEY: 'c2hvcnQ=' })).toThrow();
  });

  it('refuses private destinations in production', () => {
    expect(() =>
      loadConfig({ ...base, NODE_ENV: 'production', ALLOW_PRIVATE_DESTINATIONS: 'true' }),
    ).toThrow(/ALLOW_PRIVATE_DESTINATIONS/);
  });

  it('allows private destinations in development', () => {
    expect(
      loadConfig({ ...base, ALLOW_PRIVATE_DESTINATIONS: 'true' }).ALLOW_PRIVATE_DESTINATIONS,
    ).toBe(true);
  });
});

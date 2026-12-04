import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

const base = {
  DATABASE_URL: 'postgres://u:p@localhost/db',
  REDIS_URL: 'redis://localhost:6379',
  API_KEY_HASH_SECRET: 'x'.repeat(32),
  ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};

const without = (o: Record<string, string>, key: string) =>
  Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));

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

  describe('dashboard login settings', () => {
    const github = {
      GITHUB_CLIENT_ID: 'Iv1.0123456789abcdef',
      GITHUB_CLIENT_SECRET: 's3cr3t'.repeat(7),
      PUBLIC_URL: 'https://lab.example.org',
    };

    it('are off by default and keep the paste-a-key login', () => {
      const c = loadConfig(base);
      expect(c.GITHUB_CLIENT_ID).toBeUndefined();
      expect(c.GITHUB_CLIENT_SECRET).toBeUndefined();
      expect(c.PUBLIC_URL).toBeUndefined();
      expect(c.ALLOW_KEY_LOGIN).toBe(true);
    });

    it('turn on with the id, the secret and the public url, and the secret never prints', () => {
      const c = loadConfig({ ...base, ...github });
      expect(c.GITHUB_CLIENT_ID).toBe(github.GITHUB_CLIENT_ID);
      expect(c.GITHUB_CLIENT_SECRET?.reveal()).toBe(github.GITHUB_CLIENT_SECRET);
      expect(String(c.GITHUB_CLIENT_SECRET)).toBe('[redacted]');
      expect(JSON.stringify(c)).not.toContain(github.GITHUB_CLIENT_SECRET);
    });

    it('refuse the client id without the secret, and the secret without the id', () => {
      expect(() => loadConfig({ ...base, ...without(github, 'GITHUB_CLIENT_SECRET') })).toThrow();
      expect(() => loadConfig({ ...base, ...without(github, 'GITHUB_CLIENT_ID') })).toThrow();
    });

    it('refuse GitHub login without a public url, because the callback and Origin need it', () => {
      expect(() => loadConfig({ ...base, ...without(github, 'PUBLIC_URL') })).toThrow(/PUBLIC_URL/);
    });

    it('require https for the public url in production, but not in development', () => {
      const http = { ...github, PUBLIC_URL: 'http://localhost:5173' };
      expect(() => loadConfig({ ...base, ...http, NODE_ENV: 'production' })).toThrow(/https/);
      expect(loadConfig({ ...base, ...http, NODE_ENV: 'development' }).PUBLIC_URL).toBe(
        'http://localhost:5173',
      );
    });

    it('treat a blank value, as compose passes for a variable that is not set, as not set', () => {
      const c = loadConfig({
        ...base,
        GITHUB_CLIENT_ID: '',
        GITHUB_CLIENT_SECRET: '',
        PUBLIC_URL: '',
      });
      expect(c.GITHUB_CLIENT_ID).toBeUndefined();
      expect(c.GITHUB_CLIENT_SECRET).toBeUndefined();
      expect(c.PUBLIC_URL).toBeUndefined();
    });

    it('read ALLOW_KEY_LOGIN, which can be switched off once GitHub login works', () => {
      expect(loadConfig({ ...base, ALLOW_KEY_LOGIN: 'false' }).ALLOW_KEY_LOGIN).toBe(false);
      expect(() => loadConfig({ ...base, ALLOW_KEY_LOGIN: 'nope' })).toThrow();
    });
  });
});

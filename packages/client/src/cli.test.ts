import { mkdtempSync, readFileSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bodyOf, urlOf } from './test-util.js';
import { run, type Io } from './cli.js';
import { settingsPath } from './settings.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wl-cli-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function io(over: Partial<Io> = {}, fetchFake?: typeof fetch) {
  const out: string[] = [];
  const err: string[] = [];
  const full: Io = {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    readStdin: () => Promise.resolve('{"from":"stdin"}'),
    env: { XDG_CONFIG_HOME: dir },
    sleep: () => Promise.resolve(),
    ...(fetchFake === undefined ? {} : { fetch: fetchFake }),
    ...over,
  };
  return { io: full, out, err };
}
const saved = () => settingsPath({ XDG_CONFIG_HOME: dir });

/** The server for a whole login and a send. */
const fakeServer = vi.fn((url: string | URL | Request, init?: RequestInit) => {
  const u = urlOf(url);
  if (u.endsWith('/cli/device'))
    return Promise.resolve(
      json({
        deviceCode: 's',
        userCode: 'ABCD-2345',
        verificationUrl: 'https://x/a',
        interval: 1,
        expiresIn: 60,
      }),
    );
  if (u.endsWith('/cli/token'))
    return Promise.resolve(json({ status: 'approved', key: 'whk_secret' }));
  if (u.includes('/api/v1/sources'))
    return Promise.resolve(json({ items: [{ name: 'orders', ingestKey: 'ik' }] }));
  return Promise.resolve(json({ eventId: `e:${bodyOf(init)}` }, 202));
});

describe('the command line', () => {
  it('logs in, saves the key for the owner only, and never prints it', async () => {
    const { io: i, out, err } = io({}, fakeServer);
    expect(await run(['login', '--url', 'https://lab.example.org', '--name', 'laptop'], i)).toBe(0);
    expect(out.join('\n')).toContain('ABCD-2345');
    expect(out.join('\n') + err.join('\n')).not.toContain('whk_secret');
    expect(JSON.parse(readFileSync(saved(), 'utf8'))).toEqual({
      url: 'https://lab.example.org',
      key: 'whk_secret',
    });
    expect(statSync(saved()).mode & 0o777).toBe(0o600);
  });

  it('sends an event from the argument, or from stdin, with the saved key', async () => {
    await run(['login', '--url', 'https://lab.example.org'], io({}, fakeServer).io);
    const a = io({}, fakeServer);
    expect(await run(['send', 'orders', '{"a":1}'], a.io)).toBe(0);
    expect(a.out.join('')).toContain('Sent: e:{"a":1}');
    const b = io({}, fakeServer);
    expect(await run(['send', 'orders'], b.io)).toBe(0);
    expect(b.out.join('')).toContain('{"from":"stdin"}');
  });

  it('says to log in first when there is no key, and refuses JSON that is not', async () => {
    const a = io({}, fakeServer);
    expect(await run(['send', 'orders', '{}'], a.io)).toBe(1);
    expect(a.err.join('')).toContain('webhook-lab login');
    await run(['login'], io({}, fakeServer).io);
    const b = io({}, fakeServer);
    expect(await run(['send', 'orders', 'not json'], b.io)).toBe(2);
  });

  it('forgets the key on logout', async () => {
    await run(['login'], io({}, fakeServer).io);
    expect(existsSync(saved())).toBe(true);
    expect(await run(['logout'], io().io)).toBe(0);
    expect(existsSync(saved())).toBe(false);
  });

  it('lets the environment win over the saved login', async () => {
    await run(['login', '--url', 'https://saved.example.org'], io({}, fakeServer).io);
    const calls: string[] = [];
    const spy = vi.fn((url: string | URL | Request) => {
      calls.push(urlOf(url));
      return fakeServer(url);
    });
    await run(
      ['send', 'orders', '{}'],
      io(
        {
          env: {
            XDG_CONFIG_HOME: dir,
            WEBHOOK_LAB_URL: 'https://env.example.org',
            WEBHOOK_LAB_KEY: 'whk_env',
          },
        },
        spy,
      ).io,
    );
    expect(calls[0]).toContain('https://env.example.org/');
  });

  it('prints help for no command and fails for an unknown one', async () => {
    const a = io();
    expect(await run([], a.io)).toBe(0);
    expect(a.out.join('')).toContain('webhook-lab login');
    expect(await run(['nope'], io().io)).toBe(2);
  });
});

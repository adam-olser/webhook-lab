import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { NOW, PUBLIC, testConfig, useAuthHarness } from './testing/auth-harness';

const h = useAuthHarness();
const app = (extra: Record<string, unknown> = {}) =>
  h.make({ publicUrl: PUBLIC, clock: () => NOW, ...extra });
const started = z.object({
  deviceCode: z.string(),
  userCode: z.string(),
  verificationUrl: z.string(),
  interval: z.number(),
  expiresIn: z.number(),
});
const polled = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending') }),
  z.object({ status: z.literal('expired') }),
  z.object({ status: z.literal('approved'), key: z.string() }),
]);

const start = async (a = app(), name = 'adam-laptop') => {
  const res = await a.inject({ method: 'POST', url: '/api/v1/cli/device', payload: { name } });
  return { res, body: res.statusCode === 200 ? started.parse(res.json()) : undefined };
};
const poll = async (deviceCode: string, a = app()) =>
  polled.parse(
    (await a.inject({ method: 'POST', url: '/api/v1/cli/token', payload: { deviceCode } })).json(),
  );
const approve = (code: string, a = app(), headers = { authorization: h.bearer() }) =>
  a.inject({ method: 'POST', url: '/api/v1/cli/approve', headers, payload: { code } });

describe('signing in from the command line', () => {
  it('walks a device from a code to a working key, once', async () => {
    const a = app();
    const { body } = await start(a);
    expect(body?.verificationUrl).toBe(`${PUBLIC}/settings/access`);
    expect(body?.userCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const deviceCode = body?.deviceCode ?? '';

    expect(await poll(deviceCode, a)).toEqual({ status: 'pending' });
    const look = await a.inject({
      url: `/api/v1/cli/pending?code=${body?.userCode ?? ''}`,
      headers: { authorization: h.bearer() },
    });
    expect(look.json()).toEqual({ deviceName: 'adam-laptop' });
    expect((await approve(body?.userCode ?? '', a)).statusCode).toBe(204);

    const got = await poll(deviceCode, a);
    expect(got.status).toBe('approved');
    const key = got.status === 'approved' ? got.key : '';
    const who = await a.inject({
      url: '/api/v1/auth/session',
      headers: { authorization: `Bearer ${key}` },
    });
    expect(who.statusCode).toBe(200);
    const listed = await a.inject({
      url: '/api/v1/api-keys',
      headers: { authorization: h.bearer() },
    });
    expect(JSON.stringify(listed.json())).toContain('CLI: adam-laptop');

    expect(await poll(deviceCode, a)).toEqual({ status: 'expired' }); // the key left once
  });

  it('answers an unknown secret like an expired one, and expires after ten minutes', async () => {
    expect(await poll('not-a-real-device-code')).toEqual({ status: 'expired' });
    const { body } = await start();
    const later = app({ clock: () => NOW + 11 * 60_000 });
    expect(await poll(body?.deviceCode ?? '', later)).toEqual({ status: 'expired' });
    expect((await approve(body?.userCode ?? '', later)).statusCode).toBe(404);
  });

  it('refuses a code that does not exist, and an approval without a sign-in', async () => {
    expect((await approve('ABCD-2345')).statusCode).toBe(404);
    const { body } = await start();
    const res = await app().inject({
      method: 'POST',
      url: '/api/v1/cli/approve',
      payload: { code: body?.userCode ?? '' },
    });
    expect(res.statusCode).toBe(401);
    expect(await poll(body?.deviceCode ?? '')).toEqual({ status: 'pending' });
  });

  it('is stopped by the cap on keys, and the login stays waiting', async () => {
    const capped = app({ config: { ...testConfig, LIMIT_API_KEYS: 1 } });
    const { body } = await start(capped);
    const res = await approve(body?.userCode ?? '', capped);
    expect(res.statusCode).toBe(403);
    expect(await poll(body?.deviceCode ?? '', capped)).toEqual({ status: 'pending' });
  });

  it('wants a name for the device, of a sensible length', async () => {
    expect((await start(app(), '')).res.statusCode).toBe(400);
    expect((await start(app(), 'x'.repeat(61))).res.statusCode).toBe(400);
  });

  it('is not offered when the site has no public address', async () => {
    const res = await h
      .make({})
      .inject({ method: 'POST', url: '/api/v1/cli/device', payload: { name: 'x' } });
    expect(res.statusCode).toBe(404);
  });
});

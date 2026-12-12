import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { testConfig, useAuthHarness } from './testing/auth-harness';

const h = useAuthHarness();
const config = {
  ...testConfig,
  LIMIT_SOURCES: 3,
  LIMIT_ENDPOINTS: 4,
  LIMIT_API_KEYS: 5,
  LIMIT_EVENTS_PER_DAY: 10,
};
const amount = z.object({ used: z.number(), max: z.number().nullable() });
const usage = z.object({
  unlimited: z.boolean(),
  sources: amount,
  endpoints: amount,
  apiKeys: amount,
  eventsToday: amount,
});

const call = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
  h.make({ config }).inject({
    method,
    url: `/api/v1${url}`,
    headers: { authorization: h.bearer() },
    ...(payload ? { payload } : {}),
  });
const read = async () => usage.parse((await call('GET', '/account/usage')).json());

describe('GET /account/usage', () => {
  it('needs a key', async () => {
    const res = await h.make({ config }).inject({ method: 'GET', url: '/api/v1/account/usage' });
    expect(res.statusCode).toBe(401);
  });

  it('says what a new account has used and what it may use', async () => {
    expect(await read()).toEqual({
      unlimited: false,
      sources: { used: 0, max: 3 },
      endpoints: { used: 0, max: 4 },
      // the account starts with the one key it signed in with
      apiKeys: { used: 1, max: 5 },
      eventsToday: { used: 0, max: 10 },
    });
  });

  it('counts what was made, and not what was archived or revoked', async () => {
    const source = z
      .object({ id: z.string(), ingestKey: z.string() })
      .parse((await call('POST', '/sources', { name: 's' })).json());
    await call('POST', '/sources', { name: 'gone' }).then(async (r) => {
      await call('DELETE', `/sources/${z.object({ id: z.string() }).parse(r.json()).id}`);
    });
    const kept = z
      .object({ id: z.string() })
      .parse(
        (
          await call('POST', '/endpoints', { name: 'e', targetUrl: 'https://example.com/h' })
        ).json(),
      );
    await call('POST', '/endpoints', { name: 'x', targetUrl: 'https://example.com/x' }).then(
      async (r) => {
        await call('DELETE', `/endpoints/${z.object({ id: z.string() }).parse(r.json()).id}`);
      },
    );
    await call('POST', '/api-keys', { name: 'k' });
    await h.make({ config }).inject({
      method: 'POST',
      url: `/api/v1/ingest/${source.ingestKey}`,
      headers: { 'content-type': 'application/json' },
      payload: '{"type":"a"}',
    });
    expect(kept.id).toBeDefined();
    expect(await read()).toMatchObject({
      sources: { used: 1 },
      endpoints: { used: 1 },
      apiKeys: { used: 2 },
      eventsToday: { used: 1 },
    });
  });

  it('does not count events older than a day', async () => {
    const source = z
      .object({ id: z.string() })
      .parse((await call('POST', '/sources', { name: 's' })).json());
    await h.pool().query(
      `INSERT INTO events (source_id, raw_body, received_at)
       VALUES ($1, '\\x7b7d', now() - interval '25 hours'), ($1, '\\x7b7d', now() - interval '1 hour')`,
      [source.id],
    );
    expect((await read()).eventsToday.used).toBe(1);
  });

  it('has no caps for the operator account', async () => {
    await h.pool().query('UPDATE users SET unlimited = true');
    expect(await read()).toMatchObject({
      unlimited: true,
      sources: { max: null },
      endpoints: { max: null },
      apiKeys: { max: null },
      eventsToday: { max: null },
    });
  });
});

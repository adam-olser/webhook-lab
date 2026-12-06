import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { testConfig, useAuthHarness } from './testing/auth-harness';

const h = useAuthHarness();
const tight = { ...testConfig, LIMIT_SOURCES: 2, LIMIT_ENDPOINTS: 2, LIMIT_API_KEYS: 2 };
const errorBody = z.object({
  error: z.object({ code: z.string(), details: z.record(z.string(), z.unknown()).optional() }),
});

const create = (path: string, body: unknown, config = tight) =>
  h.make({ config }).inject({
    method: 'POST',
    url: `/api/v1${path}`,
    headers: { authorization: h.bearer() },
    payload: body as object,
  });

const CASES = [
  { path: '/sources', body: { name: 's' }, limit: 'sources' },
  {
    path: '/endpoints',
    body: { name: 'e', targetUrl: 'https://example.com/h' },
    limit: 'endpoints',
  },
  // the account starts with the one key it signed in with, so one more fills the cap of two
  { path: '/api-keys', body: { name: 'k' }, limit: 'api_keys' },
] as const;

describe.each(CASES)('the cap on $limit', ({ path, body, limit }) => {
  it('refuses the one past the cap, and says which cap it was', async () => {
    const room = limit === 'api_keys' ? 1 : 2;
    for (let i = 0; i < room; i++) expect((await create(path, body)).statusCode).toBe(201);
    const res = await create(path, body);
    expect(res.statusCode).toBe(403);
    expect(errorBody.parse(res.json())).toMatchObject({
      error: { code: 'LIMIT_REACHED', details: { limit } },
    });
  });

  it('does not apply to the operator account', async () => {
    await h.pool().query('UPDATE users SET unlimited = true');
    for (let i = 0; i < 4; i++) expect((await create(path, body)).statusCode).toBe(201);
  });
});

describe('the cap on events per day', () => {
  const capped = { ...testConfig, LIMIT_EVENTS_PER_DAY: 2 };
  const source = async () => {
    const res = await create('/sources', { name: 's' }, testConfig);
    return z.object({ ingestKey: z.string(), id: z.string() }).parse(res.json());
  };
  const send = (key: string) =>
    h.make({ config: capped }).inject({
      method: 'POST',
      url: `/api/v1/ingest/${key}`,
      headers: { 'content-type': 'application/json' },
      payload: '{"type":"a"}',
    });
  const stored = async () =>
    z
      .object({ n: z.coerce.number() })
      .parse((await h.pool().query('SELECT count(*) AS n FROM events')).rows[0]).n;

  it('stops ingesting at the cap, stores nothing more, and says when to retry', async () => {
    const s = await source();
    expect((await send(s.ingestKey)).statusCode).toBe(202);
    expect((await send(s.ingestKey)).statusCode).toBe(202);
    const res = await send(s.ingestKey);
    expect(res.statusCode).toBe(429);
    expect(errorBody.parse(res.json()).error.code).toBe('DAILY_LIMIT_REACHED');
    expect(res.headers['retry-after']).toBeDefined();
    expect(await stored()).toBe(2);
  });

  it('counts a test event from the dashboard too', async () => {
    const s = await source();
    await send(s.ingestKey);
    await send(s.ingestKey);
    const res = await h.make({ config: capped }).inject({
      method: 'POST',
      url: `/api/v1/sources/${s.id}/test-event`,
      headers: { authorization: h.bearer() },
    });
    expect(res.statusCode).toBe(429);
    expect(errorBody.parse(res.json()).error.code).toBe('DAILY_LIMIT_REACHED');
  });

  it('does not apply to the operator account', async () => {
    const s = await source();
    await h.pool().query('UPDATE users SET unlimited = true');
    for (let i = 0; i < 4; i++) expect((await send(s.ingestKey)).statusCode).toBe(202);
  });
});

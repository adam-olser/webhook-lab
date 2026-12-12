import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { testConfig, useAuthHarness } from './testing/auth-harness';

const h = useAuthHarness();
const body = z.object({
  endpoints: z.array(z.object({ id: z.string(), name: z.string(), reason: z.string() })),
});
const ids = z.object({ id: z.string() });

const one = async (sql: string, args: unknown[]) =>
  ids.parse((await h.pool().query(sql, args)).rows[0]).id;
const endpoint = (name: string) =>
  one(
    `INSERT INTO endpoints (user_id, name, target_url, signing_secret_encrypted)
     VALUES ($1, $2, 'https://example.com/h', 'x') RETURNING id`,
    [h.userId(), name],
  );
const source = () =>
  one(`INSERT INTO sources (user_id, name, ingest_key) VALUES ($1, 's', 'k') RETURNING id`, [
    h.userId(),
  ]);
/** `n` deliveries to the endpoint, each of a new event, `hours` ago, with the given status. */
const deliver = async (ep: string, status: string, n: number, hours = 1) => {
  const src = await one(`SELECT id FROM sources WHERE user_id = $1 LIMIT 1`, [h.userId()]).catch(
    source,
  );
  for (let i = 0; i < n; i++) {
    const event = await one(
      `INSERT INTO events (source_id, raw_body) VALUES ($1, '\\x7b7d') RETURNING id`,
      [src],
    );
    await h.pool().query(
      `INSERT INTO deliveries (event_id, endpoint_id, status, attempt_limit, created_at)
       VALUES ($1, $2, $3, 8, now() - make_interval(hours => $4))`,
      [event, ep, status, hours],
    );
  }
};
const read = async () => {
  const res = await h.make({ config: testConfig }).inject({
    method: 'GET',
    url: '/api/v1/account/attention',
    headers: { authorization: h.bearer() },
  });
  expect(res.statusCode).toBe(200);
  return body.parse(res.json()).endpoints;
};

describe('GET /account/attention', () => {
  it('needs a key', async () => {
    const res = await h.make({ config: testConfig }).inject({
      method: 'GET',
      url: '/api/v1/account/attention',
    });
    expect(res.statusCode).toBe(401);
  });

  it('has nothing to say about a healthy account', async () => {
    const ep = await endpoint('ok');
    await deliver(ep, 'succeeded', 3);
    expect(await read()).toEqual([]);
  });

  it('names an endpoint the service turned off, but not one you turned off', async () => {
    const gone = await endpoint('gone');
    const mine = await endpoint('mine');
    await h
      .pool()
      .query(`UPDATE endpoints SET is_active = false, disabled_reason = 'gone_410' WHERE id = $1`, [
        gone,
      ]);
    await h
      .pool()
      .query(`UPDATE endpoints SET is_active = false, disabled_reason = 'manual' WHERE id = $1`, [
        mine,
      ]);
    expect(await read()).toEqual([{ id: gone, name: 'gone', reason: 'disabled' }]);
  });

  it('names an endpoint that keeps failing: three failures in a day and no success', async () => {
    const bad = await endpoint('bad');
    await deliver(bad, 'failed', 3);
    expect(await read()).toEqual([{ id: bad, name: 'bad', reason: 'failing' }]);
  });

  it.each([
    ['only two failures', async (ep: string) => deliver(ep, 'failed', 2)],
    [
      'a success in the same day',
      async (ep: string) => {
        await deliver(ep, 'failed', 3);
        await deliver(ep, 'succeeded', 1);
      },
    ],
    ['failures older than a day', async (ep: string) => deliver(ep, 'failed', 3, 30)],
    ['deliveries still being retried', async (ep: string) => deliver(ep, 'pending', 5)],
  ])('does not name an endpoint with %s', async (_name, setup) => {
    await setup(await endpoint('e'));
    expect(await read()).toEqual([]);
  });

  it('leaves out an archived endpoint', async () => {
    const old = await endpoint('old');
    await deliver(old, 'failed', 3);
    await h
      .pool()
      .query(`UPDATE endpoints SET archived_at = now(), is_active = false WHERE id = $1`, [old]);
    expect(await read()).toEqual([]);
  });
});

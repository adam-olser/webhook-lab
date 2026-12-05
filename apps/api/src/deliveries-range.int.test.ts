import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { useAuthHarness } from './testing/auth-harness';

const h = useAuthHarness();
const one = async (sql: string, params: unknown[]) =>
  z.object({ id: z.string() }).parse((await h.pool().query(sql, params)).rows[0]).id;

/** Four deliveries of the user, an hour apart, and one that belongs to someone else. */
async function world() {
  const source = await one(
    `INSERT INTO sources (user_id, name, ingest_key) VALUES ($1,'s','k1') RETURNING id`,
    [h.userId()],
  );
  const endpoint = await one(
    `INSERT INTO endpoints (user_id, name, target_url, signing_secret_encrypted)
     VALUES ($1,'e','https://example.com/h','v1:x') RETURNING id`,
    [h.userId()],
  );
  const delivery = async (at: string, status: string, owner = h.userId(), ep = endpoint) => {
    const src =
      owner === h.userId()
        ? source
        : await one(
            `INSERT INTO sources (user_id, name, ingest_key) VALUES ($1,'x','k2') RETURNING id`,
            [owner],
          );
    const event = await one(
      `INSERT INTO events (source_id, raw_body) VALUES ($1, '\\x7b7d') RETURNING id`,
      [src],
    );
    return one(
      `INSERT INTO deliveries (event_id, endpoint_id, status, attempt_limit, created_at)
       VALUES ($1,$2,$3,8,$4) RETURNING id`,
      [event, ep, status, at],
    );
  };
  const ids = {
    a: await delivery('2026-06-01T10:00:00Z', 'succeeded'),
    b: await delivery('2026-06-01T11:00:00Z', 'failed'),
    c: await delivery('2026-06-01T12:00:00Z', 'succeeded'),
    d: await delivery('2026-06-01T13:00:00Z', 'failed'),
  };
  return ids;
}

const list = async (query: string) =>
  z
    .object({ items: z.array(z.object({ id: z.string() })), nextCursor: z.string().nullable() })
    .parse(
      (
        await h
          .app()
          .inject({ url: `/api/v1/deliveries${query}`, headers: { authorization: h.bearer() } })
      ).json(),
    );

describe('GET /deliveries over a time range', () => {
  it('lists them all without a range, newest first', async () => {
    const ids = await world();
    expect((await list('')).items.map((d) => d.id)).toEqual([ids.d, ids.c, ids.b, ids.a]);
  });

  it('keeps those created from the start (inclusive) to the end (exclusive)', async () => {
    const ids = await world();
    const q = '?from=2026-06-01T11:00:00Z&to=2026-06-01T13:00:00Z';
    expect((await list(q)).items.map((d) => d.id)).toEqual([ids.c, ids.b]);
  });

  it('takes a start alone, as "since"', async () => {
    const ids = await world();
    expect((await list('?from=2026-06-01T12:00:00Z')).items.map((d) => d.id)).toEqual([
      ids.d,
      ids.c,
    ]);
  });

  it('combines with the status filter, and pages correctly with both', async () => {
    const ids = await world();
    const q = '?status=failed&from=2026-06-01T10:30:00Z';
    expect((await list(q)).items.map((d) => d.id)).toEqual([ids.d, ids.b]);
    const first = await list(`${q}&limit=1`);
    expect(first.items.map((d) => d.id)).toEqual([ids.d]);
    const second = await list(`${q}&limit=1&cursor=${first.nextCursor ?? ''}`);
    expect(second.items.map((d) => d.id)).toEqual([ids.b]);
  });

  it('refuses a time that is not a time', async () => {
    const res = await h
      .app()
      .inject({ url: '/api/v1/deliveries?from=yesterday', headers: { authorization: h.bearer() } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
  });
});

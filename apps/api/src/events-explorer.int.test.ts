import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { NOW, useAuthHarness } from './testing/auth-harness';

const h = useAuthHarness();
const clock = () => NOW; // 2026-06-01T12:00:00Z

const one = async (sql: string, params: unknown[]) =>
  z.object({ id: z.string() }).parse((await h.pool().query(sql, params)).rows[0]).id;

/** Three events of the user (delivered, failed, no delivery) and one that belongs to someone else. */
async function world() {
  const source = await one(
    `INSERT INTO sources (user_id, name, ingest_key) VALUES ($1,'qr-studio','k1') RETURNING id`,
    [h.userId()],
  );
  const foreign = await one(
    `INSERT INTO sources (user_id, name, ingest_key) VALUES ($1,'theirs','k2') RETURNING id`,
    [h.otherUserId()],
  );
  const endpoint = await one(
    `INSERT INTO endpoints (user_id, name, target_url, signing_secret_encrypted)
     VALUES ($1,'e','https://example.com/h','v1:x') RETURNING id`,
    [h.userId()],
  );
  const event = (src: string, type: string, at: string) =>
    one(
      `INSERT INTO events (source_id, event_type, raw_body, received_at)
       VALUES ($1,$2,'\\x7b7d',$3) RETURNING id`,
      [src, type, at],
    );
  const delivered = await event(source, 'qr.generated', '2026-06-01T11:00:00Z');
  const failed = await event(source, 'qr.failed', '2026-06-01T11:20:00Z');
  await event(source, 'qr.generated', '2026-06-01T11:40:00Z');
  await event(foreign, 'qr.generated', '2026-06-01T11:30:00Z');
  const delivery = (ev: string, status: string, attempts: number) =>
    h.pool().query(
      `INSERT INTO deliveries (event_id, endpoint_id, status, attempt_count, attempt_limit)
       VALUES ($1,$2,$3,$4,8)`,
      [ev, endpoint, status, attempts],
    );
  await delivery(delivered, 'succeeded', 1);
  await delivery(failed, 'failed', 8);
  return { source };
}

const get = (url: string, app = h.make({ clock })) =>
  app.inject({ url: `/api/v1${url}`, headers: { authorization: h.bearer() } });
const rows = z.object({
  items: z.array(
    z.object({ eventType: z.string().nullable(), result: z.string(), deliveryCount: z.number() }),
  ),
});

describe('GET /events: what became of each event, and filters', () => {
  it('returns the result of each event, newest first, for the caller only', async () => {
    await world();
    const body = rows.parse((await get('/events')).json());
    expect(body.items.map((e) => [e.eventType, e.result])).toEqual([
      ['qr.generated', 'none'],
      ['qr.failed', 'failed'],
      ['qr.generated', 'delivered'],
    ]);
  });

  it.each([
    ['results=failed', ['qr.failed']],
    ['results=failed,delivered', ['qr.failed', 'qr.generated']],
    ['types=qr.failed', ['qr.failed']],
    ['types=qr.failed&types=qr.generated', ['qr.generated', 'qr.failed', 'qr.generated']],
    ['types=qr.failed,qr.generated&results=none,failed', ['qr.generated', 'qr.failed']],
    ['from=2026-06-01T11:10:00Z&to=2026-06-01T11:30:00Z', ['qr.failed']],
  ])('filters with %s', async (query, expected) => {
    await world();
    const body = rows.parse((await get(`/events?${query}`)).json());
    expect(body.items.map((e) => e.eventType)).toEqual(expected);
  });

  it('filters by source ids, and the old single sourceId still works', async () => {
    const { source } = await world();
    for (const q of [`sourceIds=${source}`, `sourceId=${source}`])
      expect(rows.parse((await get(`/events?${q}`)).json()).items).toHaveLength(3);
    const none = '00000000-0000-4000-8000-000000000000';
    expect(rows.parse((await get(`/events?sourceIds=${none}`)).json()).items).toHaveLength(0);
  });

  it.each([
    ['an unknown result', 'results=bogus'],
    ['a source id that is not a uuid', 'sourceIds=abc'],
    ['a time without a zone', 'from=2026-06-01T11:00:00'],
    ['too many types', `types=${Array.from({ length: 21 }, (_, i) => `t${String(i)}`).join(',')}`],
  ])('refuses %s with the usual error shape', async (_name, query) => {
    const res = await get(`/events?${query}`);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
  });
});

describe('GET /events/histogram', () => {
  const histogram = z.object({
    from: z.string(),
    to: z.string(),
    bucketSeconds: z.number(),
    buckets: z.array(z.object({ t: z.string(), total: z.number(), failed: z.number() })),
  });

  it('defaults to the last 24 hours in half hour buckets, zeros included', async () => {
    await world();
    const body = histogram.parse((await get('/events/histogram')).json());
    expect(body).toMatchObject({
      from: '2026-05-31T12:00:00.000Z',
      to: '2026-06-01T12:00:00.000Z',
      bucketSeconds: 1800,
    });
    expect(body.buckets).toHaveLength(48);
    expect(body.buckets.reduce((n, b) => n + b.total, 0)).toBe(3); // not the other user's
    expect(body.buckets.reduce((n, b) => n + b.failed, 0)).toBe(1);
  });

  it('picks the step from the range and follows the filters', async () => {
    await world();
    const q = 'from=2026-06-01T11:00:00Z&to=2026-06-01T12:00:00Z&results=failed';
    const body = histogram.parse((await get(`/events/histogram?${q}`)).json());
    expect(body.bucketSeconds).toBe(60);
    expect(body.buckets).toHaveLength(60);
    expect(body.buckets.filter((b) => b.total > 0).map((b) => b.t)).toEqual([
      '2026-06-01T11:20:00.000Z',
    ]);
  });

  it.each([
    ['an empty range', 'from=2026-06-01T12:00:00Z&to=2026-06-01T12:00:00Z'],
    ['a backwards range', 'from=2026-06-01T12:00:00Z&to=2026-06-01T11:00:00Z'],
    ['more than a month', 'from=2026-04-01T00:00:00Z&to=2026-06-01T00:00:00Z'],
  ])('refuses %s', async (_name, query) => {
    const res = await get(`/events/histogram?${query}`);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
  });
});

describe('GET /events/facets', () => {
  it('counts types, sources and results for the window, for the caller only', async () => {
    const { source } = await world();
    const body = z
      .object({
        types: z.array(z.object({ value: z.string(), count: z.number() })),
        sources: z.array(z.object({ value: z.string(), count: z.number() })),
        results: z.array(z.object({ value: z.string(), count: z.number() })),
      })
      .parse((await get('/events/facets')).json());
    expect(body.types).toEqual([
      { value: 'qr.generated', count: 2 },
      { value: 'qr.failed', count: 1 },
    ]);
    expect(body.sources).toEqual([{ value: source, count: 3 }]);
    expect(Object.fromEntries(body.results.map((r) => [r.value, r.count]))).toEqual({
      delivered: 1,
      failed: 1,
      none: 1,
    });
  });

  it('needs a login like every other route', async () => {
    const res = await h.make({ clock }).inject({ url: '/api/v1/events/facets' });
    expect(res.statusCode).toBe(401);
  });
});

import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createTestDatabase } from '../testing/postgres';
import { eventFacets, eventHistogram, listEvents, type EventFilter } from './explorer';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: pg.Pool;

beforeAll(async () => {
  db = await createTestDatabase(inject('pgAdminUrl'));
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  pool.on('error', () => undefined);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

const one = async (sql: string, params: unknown[] = []): Promise<string> => {
  const row = (await pool.query(sql, params)).rows[0] as { id: string } | undefined;
  if (!row) throw new Error('insert returned nothing');
  return row.id;
};

interface World {
  user: string;
  a: string;
  b: string;
  ids: Record<string, string>;
}
let w: World;

/**
 * Seven events of one user over an hour, one per interesting outcome, plus an event of another
 * user that must never show up. The names are the ones the assertions use.
 */
beforeEach(async () => {
  await pool.query('TRUNCATE users CASCADE');
  const user = await one(`INSERT INTO users (email) VALUES ('u@example.com') RETURNING id`);
  const other = await one(`INSERT INTO users (email) VALUES ('o@example.com') RETURNING id`);
  const source = (owner: string, name: string) =>
    one(`INSERT INTO sources (user_id, name, ingest_key) VALUES ($1,$2,$3) RETURNING id`, [
      owner,
      name,
      `key-${name}`,
    ]);
  const [a, b, c] = [await source(user, 'a'), await source(user, 'b'), await source(other, 'c')];
  const endpoint = (name: string) =>
    one(
      `INSERT INTO endpoints (user_id, name, target_url, signing_secret_encrypted)
       VALUES ($1,$2,'https://example.com/h','v1:x') RETURNING id`,
      [user, name],
    );
  const [e1, e2] = [await endpoint('one'), await endpoint('two')];
  const event = (src: string, type: string, at: string) =>
    one(
      `INSERT INTO events (source_id, event_type, raw_body, received_at)
       VALUES ($1,$2,'\\x7b7d',$3) RETURNING id`,
      [src, type, at],
    );
  const delivery = (ev: string, ep: string, status: string, attempts: number) =>
    pool.query(
      `INSERT INTO deliveries (event_id, endpoint_id, status, attempt_count, attempt_limit,
                               next_attempt_at, locked_until)
       VALUES ($1,$2,$3,$4,8, CASE WHEN $3 = 'pending' THEN '2026-06-01T13:30:00Z'::timestamptz END,
               CASE WHEN $3 = 'processing' THEN now() + interval '1 minute' END)`,
      [ev, ep, status, attempts],
    );
  const ids: Record<string, string> = {
    delivered: await event(a, 'qr.generated', '2026-06-01T12:00:10Z'),
    recovered: await event(a, 'qr.generated', '2026-06-01T12:10:00Z'),
    failed: await event(a, 'qr.failed', '2026-06-01T12:20:00Z'),
    pending: await event(b, 'abuse.rate_limited', '2026-06-01T12:30:00Z'),
    none: await event(b, 'qr.generated', '2026-06-01T12:40:00Z'),
    mixed: await event(a, 'qr.generated', '2026-06-01T12:50:00Z'),
    cancelled: await event(a, 'qr.generated', '2026-06-01T12:55:00Z'),
  };
  await event(c, 'qr.generated', '2026-06-01T12:05:00Z'); // someone else's
  await delivery(ids.delivered ?? '', e1, 'succeeded', 1);
  await delivery(ids.recovered ?? '', e1, 'succeeded', 3);
  await delivery(ids.failed ?? '', e1, 'failed', 8);
  await delivery(ids.pending ?? '', e1, 'pending', 1);
  await delivery(ids.mixed ?? '', e1, 'succeeded', 1);
  await delivery(ids.mixed ?? '', e2, 'failed', 8);
  await delivery(ids.cancelled ?? '', e1, 'cancelled', 0);
  w = { user, a, b, ids };
});

const idsOf = (rows: { id: string }[]) => rows.map((r) => r.id);
const named = (...names: string[]) => names.map((n) => w.ids[n]);

describe('listEvents: what became of each event', () => {
  it('says what happened to its deliveries, newest first, and nothing of other users', async () => {
    const page = await listEvents(pool, w.user, 50, {});
    expect(page.items.map((e) => e.result)).toEqual([
      'cancelled',
      'failed', // one delivery succeeded, one failed: failed wins
      'none',
      'pending',
      'failed',
      'recovered',
      'delivered',
    ]);
    expect(page.items).toHaveLength(7);
  });

  it('counts deliveries and attempts, and says when a pending one is next due', async () => {
    const rows = (await listEvents(pool, w.user, 50, {})).items;
    const by = (name: string) => rows.find((r) => r.id === w.ids[name]);
    expect(by('recovered')).toMatchObject({ deliveryCount: 1, attempts: 3, nextAttemptAt: null });
    expect(by('mixed')).toMatchObject({ deliveryCount: 2, attempts: 8 });
    expect(by('none')).toMatchObject({ deliveryCount: 0, attempts: 0 });
    expect(by('pending')?.nextAttemptAt).toBe('2026-06-01T13:30:00.000Z');
  });
});

describe('listEvents: filters', () => {
  const cases: [string, (x: World) => EventFilter, string[]][] = [
    ['by result', () => ({ results: ['failed'] }), ['mixed', 'failed']],
    [
      'by several results',
      () => ({ results: ['recovered', 'delivered'] }),
      ['recovered', 'delivered'],
    ],
    ['by type', () => ({ types: ['qr.failed'] }), ['failed']],
    [
      'by several types',
      () => ({ types: ['qr.failed', 'abuse.rate_limited'] }),
      ['pending', 'failed'],
    ],
    ['by source', (x) => ({ sourceIds: [x.b] }), ['none', 'pending']],
    ['by the single source id', (x) => ({ sourceId: x.b }), ['none', 'pending']],
    [
      'by time, end exclusive',
      () => ({ from: '2026-06-01T12:15:00Z', to: '2026-06-01T12:40:00Z' }),
      ['pending', 'failed'],
    ],
    [
      'by all of them at once',
      (x) => ({ types: ['qr.generated'], results: ['failed'], sourceIds: [x.a] }),
      ['mixed'],
    ],
  ];

  it.each(cases)('narrows %s', async (_name, filter, expected) => {
    const rows = (await listEvents(pool, w.user, 50, filter(w))).items;
    expect(idsOf(rows)).toEqual(named(...expected));
  });

  it('keeps paging correct with a filter on', async () => {
    const filter = { types: ['qr.generated'] };
    const first = await listEvents(pool, w.user, 2, filter);
    expect(first.nextCursor).not.toBeNull();
    const second = await listEvents(pool, w.user, 2, filter, first.nextCursor ?? undefined);
    const third = await listEvents(pool, w.user, 2, filter, second.nextCursor ?? undefined);
    expect([...first.items, ...second.items, ...third.items].map((e) => e.id)).toEqual(
      named('cancelled', 'mixed', 'none', 'recovered', 'delivered'),
    );
    expect(third.nextCursor).toBeNull();
  });
});

describe('eventHistogram', () => {
  const window = { from: '2026-06-01T11:30:00Z', to: '2026-06-01T13:00:00Z', bucketSeconds: 1800 };

  it('has one bar per bucket, empty ones included, split by outcome', async () => {
    const h = await eventHistogram(pool, w.user, {}, window);
    expect(h.buckets.map((b) => b.t)).toEqual([
      '2026-06-01T11:30:00.000Z',
      '2026-06-01T12:00:00.000Z',
      '2026-06-01T12:30:00.000Z',
    ]);
    expect(h.buckets[0]).toEqual({
      t: '2026-06-01T11:30:00.000Z',
      total: 0,
      delivered: 0,
      recovered: 0,
      pending: 0,
      failed: 0,
      cancelled: 0,
      none: 0,
    });
    expect(h.buckets[1]).toMatchObject({ total: 3, delivered: 1, recovered: 1, failed: 1 });
    expect(h.buckets[2]).toMatchObject({ total: 4, pending: 1, none: 1, failed: 1, cancelled: 1 });
  });

  it('follows the filters, and counts only the user’s own events', async () => {
    const h = await eventHistogram(pool, w.user, { results: ['failed'] }, window);
    expect(h.buckets.map((b) => b.total)).toEqual([0, 1, 1]);
    const all = await eventHistogram(pool, w.user, {}, window);
    expect(all.buckets.reduce((n, b) => n + b.total, 0)).toBe(7);
  });
});

describe('eventFacets', () => {
  const window = { from: '2026-06-01T11:00:00Z', to: '2026-06-01T14:00:00Z' };

  it('counts each value, most common first', async () => {
    const f = await eventFacets(pool, w.user, {}, window);
    expect(f.types).toEqual([
      { value: 'qr.generated', count: 5 },
      { value: 'abuse.rate_limited', count: 1 },
      { value: 'qr.failed', count: 1 },
    ]);
    expect(f.sources).toEqual([
      { value: w.a, count: 5 },
      { value: w.b, count: 2 },
    ]);
    expect(Object.fromEntries(f.results.map((r) => [r.value, r.count]))).toEqual({
      delivered: 1,
      recovered: 1,
      failed: 2,
      pending: 1,
      none: 1,
      cancelled: 1,
    });
  });

  it('leaves a facet’s own choice out of its counts, so the alternatives stay visible', async () => {
    const f = await eventFacets(pool, w.user, { types: ['qr.failed'] }, window);
    expect(f.types.map((t) => t.value)).toEqual([
      'qr.generated',
      'abuse.rate_limited',
      'qr.failed',
    ]);
    expect(f.sources).toEqual([{ value: w.a, count: 1 }]);
    expect(f.results).toEqual([{ value: 'failed', count: 1 }]);
  });
});

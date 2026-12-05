import type { Queue } from '@webhook-lab/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { csrf, NOW, useAuthHarness } from './testing/auth-harness';

const h = useAuthHarness();
const clock = () => NOW;
const one = async (sql: string, params: unknown[]) =>
  z.object({ id: z.string() }).parse((await h.pool().query(sql, params)).rows[0]).id;

/** A source of the user, and two endpoints subscribed to it: one to everything, one to other types. */
async function world(signed = false) {
  const source = await one(
    `INSERT INTO sources (user_id, name, ingest_key, verify_secret_encrypted)
     VALUES ($1,'qr-studio','k1',$2) RETURNING id`,
    [h.userId(), signed ? 'v1:x' : null],
  );
  const endpoint = (name: string) =>
    one(
      `INSERT INTO endpoints (user_id, name, target_url, signing_secret_encrypted)
       VALUES ($1,$2,'https://example.com/h','v1:x') RETURNING id`,
      [h.userId(), name],
    );
  const [all, other] = [await endpoint('all'), await endpoint('other-type')];
  await h
    .pool()
    .query(
      `INSERT INTO subscriptions (source_id, endpoint_id, event_type_filter) VALUES ($1,$2,NULL), ($1,$3,'order.created')`,
      [source, all, other],
    );
  return { source, all };
}

const post = (source: string, queue?: Queue, headers: Record<string, string> = {}) =>
  h.make({ clock, ...(queue === undefined ? {} : { queue }) }).inject({
    method: 'POST',
    url: `/api/v1/sources/${source}/test-event`,
    headers: { authorization: h.bearer(), ...headers },
  });

describe('POST /sources/:id/test-event', () => {
  it('stores a test event through the normal path and delivers it to matching subscriptions', async () => {
    const { source, all } = await world();
    const queued: string[] = [];
    const res = await post(source, {
      enqueue: (id) => {
        queued.push(id);
        return Promise.resolve();
      },
    });
    expect(res.statusCode).toBe(202);
    const body = z.object({ eventId: z.string(), deliveries: z.number() }).parse(res.json());
    expect(body.deliveries).toBe(1); // the filtered subscription does not match a test event

    const event = z
      .object({
        event_type: z.string(),
        payload: z.object({ type: z.string(), sentAt: z.string() }),
      })
      .parse(
        (
          await h
            .pool()
            .query('SELECT event_type, payload FROM events WHERE id = $1', [body.eventId])
        ).rows[0],
      );
    expect(event.event_type).toBe('webhook-lab.test');
    expect(event.payload).toMatchObject({
      type: 'webhook-lab.test',
      sentAt: '2026-06-01T12:00:00.000Z',
    });

    const deliveries = z
      .array(z.object({ id: z.string(), endpoint_id: z.string() }))
      .parse(
        (
          await h
            .pool()
            .query('SELECT id, endpoint_id FROM deliveries WHERE event_id = $1', [body.eventId])
        ).rows,
      );
    expect(deliveries.map((d) => d.endpoint_id)).toEqual([all]);
    expect(queued).toEqual(deliveries.map((d) => d.id)); // enqueued, as an ingested event is
    const outbox = await h.pool().query('SELECT count(*)::int AS n FROM outbox_messages');
    expect(z.object({ n: z.number() }).parse(outbox.rows[0]).n).toBe(1);
  });

  it('works for a signed source too: the owner needs no signature', async () => {
    const { source } = await world(true);
    expect((await post(source)).statusCode).toBe(202);
  });

  it('sends a fresh event every time, never a duplicate', async () => {
    const { source } = await world();
    const a = z.object({ eventId: z.string() }).parse((await post(source)).json());
    const b = z.object({ eventId: z.string() }).parse((await post(source)).json());
    expect(a.eventId).not.toBe(b.eventId);
  });

  it('is the owner’s only: someone else’s source, an unknown one and an archived one are not found', async () => {
    const foreign = await one(
      `INSERT INTO sources (user_id, name, ingest_key) VALUES ($1,'theirs','k2') RETURNING id`,
      [h.otherUserId()],
    );
    expect((await post(foreign)).statusCode).toBe(404);
    expect((await post('00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
    const { source } = await world();
    await h.pool().query('UPDATE sources SET archived_at = now() WHERE id = $1', [source]);
    expect((await post(source)).statusCode).toBe(404);
  });

  it('needs a login, and from a browser session the same-site headers like any change', async () => {
    const { source } = await world();
    const bare = await h
      .make({ clock })
      .inject({ method: 'POST', url: `/api/v1/sources/${source}/test-event` });
    expect(bare.statusCode).toBe(401);
    const s = await h.session();
    const url = `/api/v1/sources/${source}/test-event`;
    const refused = await h.app().inject({ method: 'POST', url, headers: { cookie: s.cookie } });
    expect(refused.statusCode).toBe(403);
    const ok = await h
      .app()
      .inject({ method: 'POST', url, headers: { cookie: s.cookie, ...csrf } });
    expect(ok.statusCode).toBe(202);
  });
});

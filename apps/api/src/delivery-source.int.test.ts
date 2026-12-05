import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { useAuthHarness } from './testing/auth-harness';

const h = useAuthHarness();
const id = z.object({ id: z.string() });
const one = async (sql: string, params: unknown[]) =>
  id.parse((await h.pool().query(sql, params)).rows[0]).id;

/** One delivery of an event from `sourceName` to the endpoint `endpointName`. */
async function delivery(sourceName: string, endpointName: string): Promise<string> {
  const source = await one(
    `INSERT INTO sources (user_id, name, ingest_key) VALUES ($1, $2, $3) RETURNING id`,
    [h.userId(), sourceName, `key-${sourceName}`],
  );
  const event = await one(
    `INSERT INTO events (source_id, raw_body) VALUES ($1, '\\x7b7d') RETURNING id`,
    [source],
  );
  const endpoint = await one(
    `INSERT INTO endpoints (user_id, name, target_url, signing_secret_encrypted)
     VALUES ($1, $2, 'https://example.com/h', 'v1:x') RETURNING id`,
    [h.userId(), endpointName],
  );
  await h
    .pool()
    .query(`INSERT INTO deliveries (event_id, endpoint_id, attempt_limit) VALUES ($1, $2, 8)`, [
      event,
      endpoint,
    ]);
  return source;
}

const get = async (url: string) =>
  z
    .object({ items: z.array(z.object({ id: z.string(), sourceId: z.string() })) })
    .parse(
      (
        await h.app().inject({ url: `/api/v1${url}`, headers: { authorization: h.bearer() } })
      ).json(),
    );

describe('deliveries carry the source their event came from', () => {
  it('lists the source id next to the endpoint id, for each delivery', async () => {
    const a = await delivery('qr-studio', 'receiver');
    const b = await delivery('demo', 'receiver');
    const items = (await get('/deliveries')).items;
    expect(items.map((d) => d.sourceId).sort()).toEqual([a, b].sort());
  });

  it('shows it on the deliveries an event lists too', async () => {
    const source = await delivery('qr-studio', 'receiver');
    const eventId = id.parse((await h.pool().query('SELECT id FROM events')).rows[0]).id;
    expect((await get(`/events/${eventId}/deliveries`)).items[0]?.sourceId).toBe(source);
  });
});

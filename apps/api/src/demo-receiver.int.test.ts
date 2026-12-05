import { encryptSecret, generateWebhookSecret, signWebhook } from '@webhook-lab/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { NOW, useAuthHarness } from './testing/auth-harness';

const h = useAuthHarness();
const KEY = Buffer.alloc(32, 1); // the harness's encryption key
const BODY = Buffer.from('{"type":"qr.generated"}');
const STEADY = '00000000-0000-4000-8000-000000000001'; // never flaky
const FLAKY = '00000000-0000-4000-8000-000000000005'; // flaky for its first two attempts
const nowSec = Math.floor(NOW / 1000);

/** An endpoint with a known secret and a delivery with the given id, on its nth attempt. */
async function delivery(id: string, attempt: number): Promise<string> {
  const secret = generateWebhookSecret();
  const one = async (sql: string, params: unknown[]) =>
    z.object({ id: z.string() }).parse((await h.pool().query(sql, params)).rows[0]).id;
  const source = await one(
    `INSERT INTO sources (user_id, name, ingest_key) VALUES ($1, 's', $2) RETURNING id`,
    [h.userId(), `k-${id}`],
  );
  const event = await one(`INSERT INTO events (source_id, raw_body) VALUES ($1, $2) RETURNING id`, [
    source,
    BODY,
  ]);
  const endpoint = await one(
    `INSERT INTO endpoints (user_id, name, target_url, signing_secret_encrypted)
     VALUES ($1, 'e', 'https://lab.example.org/hooks/demo', $2) RETURNING id`,
    [h.userId(), encryptSecret(secret, KEY)],
  );
  await h.pool().query(
    `INSERT INTO deliveries (id, event_id, endpoint_id, attempt_count, attempt_limit)
     VALUES ($1, $2, $3, $4, 8)`,
    [id, event, endpoint, attempt],
  );
  return secret;
}

const receive = (
  id: string,
  secret: string,
  over: { body?: Buffer; ts?: number; signWith?: string } = {},
) => {
  const body = over.body ?? BODY;
  const ts = over.ts ?? nowSec;
  return h.make({ clock: () => NOW }).inject({
    method: 'POST',
    url: '/hooks/demo',
    headers: {
      'content-type': 'application/json',
      'webhook-id': id,
      'webhook-timestamp': String(ts),
      'webhook-signature': signWebhook(over.signWith ?? secret, id, ts, BODY),
    },
    payload: body,
  });
};

describe('POST /hooks/demo', () => {
  it('accepts a delivery signed with its own endpoint secret', async () => {
    const secret = await delivery(STEADY, 1);
    const res = await receive(STEADY, secret);
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('ok');
  });

  it('fails a flaky delivery on its first two attempts, then accepts it', async () => {
    const secret = await delivery(FLAKY, 1);
    expect((await receive(FLAKY, secret)).statusCode).toBe(503);
    await h.pool().query('UPDATE deliveries SET attempt_count = 2 WHERE id = $1', [FLAKY]);
    expect((await receive(FLAKY, secret)).statusCode).toBe(503);
    await h.pool().query('UPDATE deliveries SET attempt_count = 3 WHERE id = $1', [FLAKY]);
    expect((await receive(FLAKY, secret)).statusCode).toBe(200);
  });

  it.each([
    ['a signature made with another secret', { signWith: generateWebhookSecret() }],
    ['a body that was changed after signing', { body: Buffer.from('{"type":"tampered"}') }],
    ['a stale timestamp', { ts: nowSec - 3600 }],
  ])('refuses %s, even for a delivery that would otherwise be accepted', async (_n, over) => {
    const secret = await delivery(STEADY, 1);
    const res = await receive(STEADY, secret, over);
    expect(res.statusCode).toBe(401);
    expect(res.body).toBe('signature not verified');
  });

  it('answers a delivery nobody knows, and a malformed id, exactly like a bad signature', async () => {
    const secret = generateWebhookSecret();
    const unknown = await receive('00000009-0000-4000-8000-000000000000', secret);
    const malformed = await receive('not-a-uuid', secret);
    for (const res of [unknown, malformed]) {
      expect(res.statusCode).toBe(401);
      expect(res.body).toBe('signature not verified');
    }
  });

  it('refuses a request with no signature headers at all', async () => {
    const res = await h.app().inject({ method: 'POST', url: '/hooks/demo', payload: '{}' });
    expect(res.statusCode).toBe(401);
  });

  it('logs neither the body nor the signature', async () => {
    const secret = await delivery(STEADY, 1);
    await receive(STEADY, secret);
    const all = h.logs();
    expect(all).not.toContain('qr.generated');
    expect(all).not.toContain(signWebhook(secret, STEADY, nowSec, BODY));
  });
});

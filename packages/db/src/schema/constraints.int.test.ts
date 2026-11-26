import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createTestDatabase } from '../testing/postgres';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let client: pg.Client;
let sourceId: string;
let endpointId: string;
let eventId: string;

async function one(sql: string, params: unknown[] = []): Promise<Record<string, unknown>> {
  const res = await client.query<Record<string, unknown>>(sql, params);
  const row = res.rows[0];
  if (!row) throw new Error('no row');
  return row;
}

beforeAll(async () => {
  db = await createTestDatabase(inject('pgAdminUrl'));
  client = new pg.Client({ connectionString: db.url });
  await client.connect();
});
afterAll(async () => {
  await client.end();
  await db.drop();
});

beforeEach(async () => {
  await client.query('TRUNCATE users CASCADE');
  const user = await one(`INSERT INTO users (email) VALUES ('a@b.c') RETURNING id`);
  const s = await one(
    `INSERT INTO sources (user_id, name, ingest_key) VALUES ($1, 's', 'k') RETURNING id`,
    [user.id],
  );
  const e = await one(
    `INSERT INTO endpoints (user_id, name, target_url, signing_secret_encrypted)
     VALUES ($1, 'e', 'https://example.com/hook', 'v1:x') RETURNING id`,
    [user.id],
  );
  const ev = await one(
    `INSERT INTO events (source_id, raw_body) VALUES ($1, '\\x7b7d') RETURNING id`,
    [s.id],
  );
  sourceId = String(s.id);
  endpointId = String(e.id);
  eventId = String(ev.id);
});

const delivery = (cols: string, vals: string) =>
  client.query(
    `INSERT INTO deliveries (event_id, endpoint_id, attempt_limit, ${cols}) VALUES ($1, $2, 8, ${vals})`,
    [eventId, endpointId],
  );

describe('deliveries constraints', () => {
  it('applies defaults: pending, due now, trigger initial', async () => {
    await delivery('attempt_count', '0');
    const r = await one('SELECT status, pending_trigger, next_attempt_at FROM deliveries');
    expect(r).toMatchObject({ status: 'pending', pending_trigger: 'initial' });
    expect(r.next_attempt_at).toBeInstanceOf(Date);
  });
  it('rejects an unknown status', async () => {
    await expect(delivery('status', `'weird'`)).rejects.toThrow(/deliveries_status_valid/);
  });
  it('rejects an unknown trigger', async () => {
    await expect(delivery('pending_trigger', `'x'`)).rejects.toThrow(/deliveries_trigger_valid/);
  });
  it('rejects processing without a lease', async () => {
    await expect(delivery('status', `'processing'`)).rejects.toThrow(
      /deliveries_processing_has_lease/,
    );
  });
  it('rejects pending without a due time', async () => {
    await expect(delivery('next_attempt_at', 'NULL')).rejects.toThrow(
      /deliveries_pending_has_due_time/,
    );
  });
  it('rejects attempt_count above attempt_limit', async () => {
    await expect(delivery('attempt_count', '9')).rejects.toThrow(
      /deliveries_attempts_within_limit/,
    );
  });
  it('rejects a second delivery for the same event and endpoint', async () => {
    await delivery('attempt_count', '0');
    await expect(delivery('attempt_count', '0')).rejects.toThrow(/deliveries_event_endpoint_uq/);
  });
  it('bumps updated_at by trigger', async () => {
    await delivery('attempt_count', '0');
    await client.query(`UPDATE deliveries SET updated_at = now() - interval '1 hour'`);
    await client.query(`UPDATE deliveries SET last_error = 'x'`);
    const r = await one(`SELECT updated_at > now() - interval '1 minute' AS fresh FROM deliveries`);
    expect(r.fresh).toBe(true);
  });
});

describe('delivery_attempts constraints', () => {
  const attempt = (n: number, extra = 'NULL') =>
    client.query(
      `INSERT INTO delivery_attempts (delivery_id, attempt_number, trigger, request_started_at, error_category)
       SELECT id, $1, 'initial', now(), ${extra} FROM deliveries`,
      [n],
    );
  beforeEach(async () => {
    await delivery('attempt_count', '0');
  });
  it('rejects a duplicate attempt number', async () => {
    await attempt(1);
    await expect(attempt(1)).rejects.toThrow(/delivery_attempts_number_uq/);
  });
  it('rejects an unknown error category', async () => {
    await expect(attempt(1, `'nope'`)).rejects.toThrow(/error_category_valid/);
  });
});

describe('other constraints', () => {
  it('rejects a non-http target_url', async () => {
    await expect(client.query(`UPDATE endpoints SET target_url = 'ftp://x'`)).rejects.toThrow(
      /endpoints_target_url_scheme/,
    );
  });
  it('rejects a duplicate ingest_key', async () => {
    await expect(
      client.query(
        `INSERT INTO sources (user_id, name, ingest_key) SELECT user_id, 'd', 'k' FROM sources`,
      ),
    ).rejects.toThrow(/sources_ingest_key_unique/);
  });
  it('dedupes external_event_id per source but allows many NULLs', async () => {
    const ins = (ext: string | null) =>
      client.query(
        `INSERT INTO events (source_id, raw_body, external_event_id) VALUES ($1, '\\x7b7d', $2)`,
        [sourceId, ext],
      );
    await ins(null);
    await ins(null);
    await ins('evt_1');
    await expect(ins('evt_1')).rejects.toThrow(/events_source_external_id_uq/);
  });
  it('rejects a duplicate subscription', async () => {
    const sub = () =>
      client.query(`INSERT INTO subscriptions (source_id, endpoint_id) VALUES ($1, $2)`, [
        sourceId,
        endpointId,
      ]);
    await sub();
    await expect(sub()).rejects.toThrow(/subscriptions_source_id_endpoint_id_pk/);
  });
  it('rejects an event for a missing source', async () => {
    await expect(
      client.query(`INSERT INTO events (source_id, raw_body) VALUES (uuidv7(), '\\x7b7d')`),
    ).rejects.toThrow(/foreign key/);
  });
});

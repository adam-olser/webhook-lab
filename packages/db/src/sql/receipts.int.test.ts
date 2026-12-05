import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { seedBase, type Seed } from '../testing/fixtures';
import { createTestDatabase } from '../testing/postgres';
import { scheduleDeliveries } from './deliveries';
import { findReceiptContext } from './receipts';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: pg.Pool;
let seed: Seed;

beforeAll(async () => {
  db = await createTestDatabase(inject('pgAdminUrl'));
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  pool.on('error', () => undefined);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});
beforeEach(async () => {
  seed = await seedBase(pool, 'https://example.com/hook', 'v1:current');
});

const delivery = async (): Promise<string> => {
  const [id] = await scheduleDeliveries(pool, seed.eventId, [seed.endpointId], 8);
  if (!id) throw new Error('no delivery');
  return id;
};

describe('findReceiptContext', () => {
  it('gives the endpoint secret and the attempt being made, nothing else', async () => {
    const id = await delivery();
    await pool.query('UPDATE deliveries SET attempt_count = 2 WHERE id = $1', [id]);
    expect(await findReceiptContext(pool, id)).toEqual({
      attempt: 2,
      secrets: ['v1:current'],
    });
  });

  it('adds the previous secret only while its grace period lasts', async () => {
    const id = await delivery();
    await pool.query(
      `UPDATE endpoints SET previous_signing_secret_encrypted = 'v1:old',
              previous_secret_expires_at = now() + interval '1 hour' WHERE id = $1`,
      [seed.endpointId],
    );
    expect((await findReceiptContext(pool, id))?.secrets).toEqual(['v1:current', 'v1:old']);
    await pool.query(
      `UPDATE endpoints SET previous_secret_expires_at = now() - interval '1 second' WHERE id = $1`,
      [seed.endpointId],
    );
    expect((await findReceiptContext(pool, id))?.secrets).toEqual(['v1:current']);
  });

  it('knows nothing of a delivery that does not exist', async () => {
    expect(await findReceiptContext(pool, '00000000-0000-4000-8000-000000000000')).toBeUndefined();
  });
});

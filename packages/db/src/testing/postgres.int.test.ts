import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createTestDatabase } from './postgres';

describe('testcontainers postgres helper', () => {
  let db: Awaited<ReturnType<typeof createTestDatabase>>;
  beforeAll(async () => {
    db = await createTestDatabase(inject('pgAdminUrl'));
  });
  afterAll(async () => {
    await db.drop();
  });

  it('gives an isolated database on PostgreSQL 18 with uuidv7()', async () => {
    const client = new pg.Client({ connectionString: db.url });
    await client.connect();
    const res = await client.query<{ id: string }>('SELECT uuidv7() AS id');
    await client.end();
    expect(res.rows[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

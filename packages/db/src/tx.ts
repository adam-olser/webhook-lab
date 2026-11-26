import type pg from 'pg';

/** Runs `fn` in one transaction; commits on return, rolls back on throw. */
export async function withTx<T>(pool: pg.Pool, fn: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e: unknown) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

import type { QueryResultRow } from 'pg';
import type { z } from 'zod';

export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: QueryResultRow[] }>;
}

/** Every raw query parses its rows with a schema (rules T5). */
export async function select<S extends z.ZodType>(
  db: Queryable,
  schema: S,
  text: string,
  values: unknown[] = [],
): Promise<z.infer<S>[]> {
  const res = await db.query(text, values);
  return res.rows.map((row) => schema.parse(row));
}

/** Readiness probe. */
export async function pingDatabase(db: Queryable): Promise<void> {
  await db.query('SELECT 1');
}

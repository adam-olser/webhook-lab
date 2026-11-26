import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate as run } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

/** Applies all migrations. Run as a one-off job, never on app boot. */
export async function migrate(databaseUrl: string): Promise<void> {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
  try {
    await run(drizzle(pool), { migrationsFolder: `${import.meta.dirname}/../migrations` });
  } finally {
    await pool.end();
  }
}

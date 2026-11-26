import { generateApiKey, loadConfig } from '@webhook-lab/core';
import { createUserWithApiKey } from '@webhook-lab/db';
import pg from 'pg';

/** Seeds the single user and prints a new API key once: `pnpm --filter @webhook-lab/api create-key you@example.com`. */
const email = process.argv[2] ?? 'admin@example.com';
const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.DATABASE_URL });
const key = generateApiKey(config.API_KEY_HASH_SECRET);
await createUserWithApiKey(pool, { email, keyName: 'cli', prefix: key.prefix, keyHash: key.hash });
await pool.end();
process.stdout.write(`API key (shown once): ${key.key}\n`);

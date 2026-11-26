import { loadConfig } from '@webhook-lab/core';
import pg from 'pg';
import { buildApp } from './app';
import { createBullQueue } from './queue';

const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.DATABASE_URL });
const redis = new URL(config.REDIS_URL);
const queue = createBullQueue({ host: redis.hostname, port: Number(redis.port || 6379) });
const app = buildApp({
  pool,
  queue,
  config,
  encryptionKey: Buffer.from(config.ENCRYPTION_KEY, 'base64'),
  apiKeyPepper: config.API_KEY_HASH_SECRET,
});

const shutdown = (): void => {
  void app
    .close()
    .then(() => queue.close())
    .then(() => pool.end());
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);

await app.listen({ port: config.PORT, host: '0.0.0.0' });

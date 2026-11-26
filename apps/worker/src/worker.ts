import { loadConfig } from '@webhook-lab/core';
import pg from 'pg';
import { createUndiciSender } from './http/sender';
import { processDelivery, type WorkerDeps } from './process-delivery';
import { createBullQueue, startConsumer } from './queue';
import { startDispatcher } from './dispatcher';
import { startRetention } from './retention';
import { startSweeper } from './sweeper';

const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.DATABASE_URL });
const redis = new URL(config.REDIS_URL);
const connection = { host: redis.hostname, port: Number(redis.port || 6379) };
const queue = createBullQueue(connection);

const deps: WorkerDeps = {
  pool,
  queue,
  send: createUndiciSender({ allowPrivate: config.ALLOW_PRIVATE_DESTINATIONS }),
  encryptionKey: Buffer.from(config.ENCRYPTION_KEY, 'base64'),
  policy: {
    baseMs: config.RETRY_BASE_MS,
    capMs: 3_600_000,
    retryAfterMaxMs: config.RETRY_AFTER_MAX_MS,
  },
  random: Math.random,
  config,
  log: (msg, fields) => {
    console.info(JSON.stringify({ msg, ...fields }));
  },
};

const consumer = startConsumer(connection, (id) => processDelivery(deps, id));
const stopSweeper = startSweeper(deps, deps.log);
const stopDispatcher = startDispatcher(deps, deps.log);
const stopRetention = startRetention(pool, config.RETENTION_DAYS, deps.log);

const shutdown = (): void => {
  stopSweeper();
  stopDispatcher();
  stopRetention();
  void consumer
    .close()
    .then(() => queue.close())
    .then(() => pool.end());
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);

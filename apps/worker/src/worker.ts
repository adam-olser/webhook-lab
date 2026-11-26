import { loadConfig } from '@webhook-lab/core';
import pg from 'pg';
import { undiciSender } from './http/sender';
import { processDelivery, type WorkerDeps } from './process-delivery';
import { createBullQueue, startConsumer } from './queue';

const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.DATABASE_URL });
const redis = new URL(config.REDIS_URL);
const connection = { host: redis.hostname, port: Number(redis.port || 6379) };
const queue = createBullQueue(connection);

const deps: WorkerDeps = {
  pool,
  queue,
  send: undiciSender,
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

const shutdown = (): void => {
  void consumer
    .close()
    .then(() => queue.close())
    .then(() => pool.end());
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);

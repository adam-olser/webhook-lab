import { loadConfig } from '@webhook-lab/core';
import pg from 'pg';
import { createUndiciSender } from './http/sender';
import { buildMetricsServer, createWorkerMetrics } from './metrics';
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

const { registry, metrics } = createWorkerMetrics();
const metricsServer = buildMetricsServer(registry);
await metricsServer.listen({ port: config.WORKER_METRICS_PORT, host: '0.0.0.0' });

const deps: WorkerDeps = {
  metrics,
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
const stopRetention = startRetention(
  pool,
  config.RETENTION_DAYS,
  config.LIMIT_RETENTION_DAYS,
  deps.log,
);

const shutdown = (): void => {
  stopSweeper();
  stopDispatcher();
  stopRetention();
  void metricsServer.close();
  void consumer
    .close()
    .then(() => queue.close())
    .then(() => pool.end());
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);

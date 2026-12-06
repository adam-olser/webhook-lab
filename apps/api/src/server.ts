import { loadConfig } from '@webhook-lab/core';
import pg from 'pg';
import { buildApp } from './app';
import { createGithubClient } from './github';
import { buildMetricsServer, createApiMetrics } from './metrics';
import { createBullQueue } from './queue';

const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.DATABASE_URL });
const redis = new URL(config.REDIS_URL);
const queue = createBullQueue({ host: redis.hostname, port: Number(redis.port || 6379) });
const metrics = createApiMetrics();
const metricsServer = buildMetricsServer(metrics.registry);
const app = buildApp({
  metrics,
  pool,
  queue,
  config,
  publicSourceIds: config.PUBLIC_SOURCE_IDS,
  ...(config.WEB_DIST_DIR === undefined ? {} : { webRoot: config.WEB_DIST_DIR }),
  trustProxy: config.TRUST_PROXY,
  ...(config.PUBLIC_URL === undefined ? {} : { publicUrl: config.PUBLIC_URL }),
  ...(config.GITHUB_CLIENT_ID === undefined || config.GITHUB_CLIENT_SECRET === undefined
    ? {}
    : {
        github: {
          clientId: config.GITHUB_CLIENT_ID,
          port: createGithubClient({
            clientId: config.GITHUB_CLIENT_ID,
            clientSecret: config.GITHUB_CLIENT_SECRET,
          }),
        },
      }),
  signup: {
    open: config.SIGNUP === 'open',
    minAgeDays: config.SIGNUP_MIN_ACCOUNT_AGE_DAYS,
    maxAccounts: config.SIGNUP_MAX_ACCOUNTS,
    perAddressPerHour: config.SIGNUP_PER_ADDRESS_PER_HOUR,
  },
  login: { github: config.GITHUB_CLIENT_ID !== undefined, keyLogin: config.ALLOW_KEY_LOGIN },
  encryptionKey: Buffer.from(config.ENCRYPTION_KEY, 'base64'),
  apiKeyPepper: config.API_KEY_HASH_SECRET,
});

const shutdown = (): void => {
  void metricsServer
    .close()
    .then(() => app.close())
    .then(() => queue.close())
    .then(() => pool.end());
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);

await metricsServer.listen({ port: config.METRICS_PORT, host: '0.0.0.0' });
await app.listen({ port: config.PORT, host: '0.0.0.0' });

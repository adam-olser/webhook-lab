import { loadConfig } from '@webhook-lab/core';
import Fastify from 'fastify';

const config = loadConfig();
const app = Fastify({ logger: { level: config.LOG_LEVEL } });

app.get('/api/v1/health/live', () => ({ status: 'ok' }));

const shutdown = (): void => {
  void app.close();
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);

await app.listen({ port: config.PORT, host: '0.0.0.0' });

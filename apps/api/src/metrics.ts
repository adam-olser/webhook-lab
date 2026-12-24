import Fastify, { type FastifyInstance } from 'fastify';
import { Counter, Histogram, Registry } from '@prometheus-io/client';

export function createApiMetrics() {
  const registry = new Registry();
  const ingest = new Counter({
    name: 'webhooklab_ingest_total',
    help: 'Ingest requests by result',
    labelNames: ['result'],
    registers: [registry],
  });
  const logins = new Counter({
    name: 'webhooklab_auth_logins_total',
    help: 'Dashboard sign-in attempts by result',
    labelNames: ['result'],
    registers: [registry],
  });
  const duration = new Histogram({
    name: 'webhooklab_http_request_duration_seconds',
    help: 'API request duration',
    labelNames: ['method', 'route', 'status'],
    buckets: [0.005, 0.025, 0.1, 0.5, 2],
    registers: [registry],
  });
  return { registry, ingest, logins, duration };
}
export type ApiMetrics = ReturnType<typeof createApiMetrics>;

/** Separate internal port: /metrics is never exposed on the public listener. */
export function buildMetricsServer(registry: Registry): FastifyInstance {
  const app = Fastify({ logger: false });
  app.get('/metrics', async (_req, reply) =>
    reply.type(registry.contentType).send(await registry.metrics()),
  );
  return app;
}

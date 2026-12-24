import Fastify, { type FastifyInstance } from 'fastify';
import { Counter, Histogram, Registry } from '@prometheus-io/client';

export interface WorkerMetrics {
  attempt(outcome: string, durationMs: number): void;
}

/** The worker has no public HTTP surface, so it serves /metrics on its own port. */
export function createWorkerMetrics(): { registry: Registry; metrics: WorkerMetrics } {
  const registry = new Registry();
  const attempts = new Counter({
    name: 'webhooklab_delivery_attempts_total',
    help: 'Delivery attempts by classified outcome',
    labelNames: ['outcome'],
    registers: [registry],
  });
  const duration = new Histogram({
    name: 'webhooklab_delivery_attempt_duration_seconds',
    help: 'Outbound request duration',
    buckets: [0.05, 0.25, 1, 5, 15],
    registers: [registry],
  });
  return {
    registry,
    metrics: {
      attempt: (outcome, ms) => {
        attempts.inc({ outcome });
        duration.observe(ms / 1000);
      },
    },
  };
}

export function buildMetricsServer(registry: Registry): FastifyInstance {
  const app = Fastify({ logger: false });
  app.get('/metrics', async (_req, reply) =>
    reply.type(registry.contentType).send(await registry.metrics()),
  );
  return app;
}

import { describe, expect, it } from 'vitest';
import { buildMetricsServer, createWorkerMetrics } from './metrics';

describe('worker metrics', () => {
  it('serves what Prometheus scrapes, in the classic text format', async () => {
    const { registry, metrics } = createWorkerMetrics();
    metrics.attempt('success', 120);
    const app = buildMetricsServer(registry);

    const res = await app.inject({ method: 'GET', url: '/metrics' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/plain; version=0.0.4; charset=utf-8');
    expect(res.body).toContain('webhooklab_delivery_attempts_total{outcome="success"} 1');
    expect(res.body).toContain('webhooklab_delivery_attempt_duration_seconds_bucket{le="0.25"} 1');
    await app.close();
  });
});

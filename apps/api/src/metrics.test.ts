import { describe, expect, it } from 'vitest';
import { buildMetricsServer, createApiMetrics } from './metrics';

describe('api metrics', () => {
  it('serves what Prometheus scrapes, in the classic text format', async () => {
    const { registry, ingest, duration } = createApiMetrics();
    ingest.inc({ result: 'accepted' });
    duration.observe({ method: 'POST', route: '/in/:key', status: '202' }, 0.01);
    const app = buildMetricsServer(registry);

    const res = await app.inject({ method: 'GET', url: '/metrics' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/plain; version=0.0.4; charset=utf-8');
    expect(res.body).toContain('webhooklab_ingest_total{result="accepted"} 1');
    expect(res.body).toContain(
      'webhooklab_http_request_duration_seconds_bucket{le="0.025",method="POST",route="/in/:key",status="202"} 1',
    );
    await app.close();
  });
});

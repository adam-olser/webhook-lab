import type { SourceId } from '@webhook-lab/core';
import {
  publicEventSchema,
  publicOverview,
  publicRecentEvents,
  publicTimeseries,
} from '@webhook-lab/db';
import type pg from 'pg';
import { z } from 'zod';
import { defineRoute, type Route } from '../route';

/**
 * Unauthenticated, read-only, aggregate views of the sources the operator opted in with
 * PUBLIC_SOURCE_IDS. The queries live in packages/db/src/sql/public.ts and cannot return
 * payloads, headers, URLs or secrets.
 */
export function publicRoutes(pool: pg.Pool, sourceIds: readonly SourceId[]): Route[] {
  return [
    defineRoute({
      method: 'GET',
      path: '/public/overview',
      summary: 'Public: totals, delivery counts by status and latency',
      response: z.object({
        sources: z.array(z.object({ name: z.string() })),
        deliveries: z.record(z.string(), z.number()),
        events: z.object({ total: z.number(), last24h: z.number() }),
        latencyMs: z.object({ p50: z.number(), p95: z.number() }).nullable(),
      }),
      handler: () => publicOverview(pool, sourceIds),
    }),
    defineRoute({
      method: 'GET',
      path: '/public/timeseries',
      summary: 'Public: events and attempts per time bucket',
      query: z.object({ window: z.enum(['1h', '6h', '24h', '7d']).default('24h') }),
      response: z.object({
        bucketSeconds: z.number(),
        points: z.array(
          z.object({ t: z.string(), events: z.number(), ok: z.number(), failed: z.number() }),
        ),
      }),
      handler: ({ query }) => publicTimeseries(pool, sourceIds, query.window),
    }),
    defineRoute({
      method: 'GET',
      path: '/public/events',
      summary: 'Public: the most recent events and where they were delivered',
      query: z.object({ limit: z.coerce.number().int().min(1).max(50).default(20) }),
      response: z.object({ items: z.array(publicEventSchema) }),
      handler: async ({ query }) => ({
        items: await publicRecentEvents(pool, sourceIds, query.limit),
      }),
    }),
  ];
}

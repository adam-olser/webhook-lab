import { z } from 'zod';
import { RESULTS } from './explorer-model';

const KEY = 'webhook-lab-api-key';
export const getKey = (): string => sessionStorage.getItem(KEY) ?? '';
export const setKey = (k: string): void => {
  sessionStorage.setItem(KEY, k);
};

export const page = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });

export const source = z.object({
  id: z.string(),
  name: z.string(),
  ingestKey: z.string(),
  signed: z.boolean(),
  createdAt: z.string(),
});
export type Source = z.infer<typeof source>;
export const endpoint = z.object({
  id: z.string(),
  name: z.string(),
  targetUrl: z.string(),
  isActive: z.boolean(),
  disabledReason: z.string().nullable(),
});
const event = z.object({
  id: z.string(),
  sourceId: z.string(),
  eventType: z.string().nullable(),
  externalEventId: z.string().nullable(),
  receivedAt: z.string(),
});
export const eventRow = event.extend({
  result: z.enum(RESULTS),
  deliveryCount: z.number(),
  attempts: z.number(),
  nextAttemptAt: z.string().nullable(),
});
const count = z.number();
export const histogram = z.object({
  from: z.string(),
  to: z.string(),
  bucketSeconds: z.number(),
  buckets: z.array(
    z.object({
      t: z.string(),
      total: count,
      delivered: count,
      recovered: count,
      pending: count,
      failed: count,
      cancelled: count,
      none: count,
    }),
  ),
});
export const facets = z.object({
  types: z.array(z.object({ value: z.string(), count })),
  sources: z.array(z.object({ value: z.string(), count })),
  results: z.array(z.object({ value: z.enum(RESULTS), count })),
});
export const eventDetail = event.extend({
  payload: z.unknown(),
  headers: z.unknown(),
  requestId: z.string().nullable(),
});
export const delivery = z.object({
  id: z.string(),
  eventId: z.string(),
  sourceId: z.string(),
  endpointId: z.string(),
  status: z.string(),
  attemptCount: z.number(),
  attemptLimit: z.number(),
  nextAttemptAt: z.string().nullable(),
  lastError: z.string().nullable(),
  createdAt: z.string(),
});
export type Delivery = z.infer<typeof delivery>;
export const attempt = z.object({
  attemptNumber: z.number(),
  trigger: z.string(),
  requestStartedAt: z.string(),
  responseStatus: z.number().nullable(),
  responseBodyExcerpt: z.string().nullable(),
  errorCategory: z.string().nullable(),
  errorMessage: z.string().nullable(),
  durationMs: z.number().nullable(),
});
export type Attempt = z.infer<typeof attempt>;
export const sessionRow = z.object({
  id: z.string(),
  deviceLabel: z.string().nullable(),
  createdAt: z.string(),
  lastSeenAt: z.string(),
  current: z.boolean(),
});
export const apiKeyRow = z.object({
  id: z.string(),
  name: z.string(),
  prefix: z.string(),
  lastUsedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  createdAt: z.string(),
});
export const stats = z.object({ deliveries: z.record(z.string(), z.number()) });

const amount = z.object({ used: z.number(), max: z.number().nullable() });
export const usage = z.object({
  unlimited: z.boolean(),
  sources: amount,
  endpoints: amount,
  apiKeys: amount,
  eventsToday: amount,
});

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details?: unknown,
  ) {
    super(`${String(status)} ${code}`);
  }
}

const errorBody = z.object({ error: z.object({ code: z.string(), details: z.unknown() }) });

const apiError = (status: number, e: ReturnType<typeof errorBody.safeParse>) =>
  e.success
    ? new ApiError(status, e.data.error.code, e.data.error.details)
    : new ApiError(status, 'UNKNOWN');

const limitDetails = z.object({ limit: z.string(), max: z.number() });
const LIMIT_NAMES: Record<string, [string, string]> = {
  sources: ['sources', ''],
  endpoints: ['endpoints', ' Archive one to add another.'],
  api_keys: ['API keys', ' Revoke an unused one to add another.'],
};

/** A plain sentence for the two per-account limit errors; any other error keeps its own message. */
export function friendlyError(e: Error): string {
  if (!(e instanceof ApiError)) return e.message;
  if (e.code === 'DAILY_LIMIT_REACHED')
    return 'Daily event limit reached. It resets as older events age out; try again in about an hour.';
  const d = limitDetails.safeParse(e.details);
  const name = d.success ? LIMIT_NAMES[d.data.limit] : undefined;
  if (e.code !== 'LIMIT_REACHED' || !d.success || name === undefined) return e.message;
  return `You have reached the limit of ${String(d.data.max)} ${name[0]} on this account.${name[1]}`;
}

/** Every response is parsed at the boundary (rules T1). */
export async function api<S extends z.ZodType>(
  schema: S,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<z.infer<S>> {
  // A pasted key is sent as a Bearer token. A browser session is a cookie, which the browser attaches
  // itself; its changes also carry a fixed header that another site cannot add (ADR 15, CSRF).
  const key = getKey();
  const res = await fetch(`/api/v1${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(key === '' ? {} : { authorization: `Bearer ${key}` }),
      ...(method === 'GET' ? {} : { 'x-requested-with': 'webhook-lab' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json: unknown = res.status === 204 ? {} : await res.json();
  if (!res.ok) {
    const e = errorBody.safeParse(json);
    throw apiError(res.status, e);
  }
  return schema.parse(json);
}

export const publicOverview = z.object({
  sources: z.array(z.object({ name: z.string() })),
  deliveries: z.record(z.string(), z.number()),
  events: z.object({ total: z.number(), last24h: z.number() }),
  latencyMs: z.object({ p50: z.number(), p95: z.number() }).nullable(),
});
export const publicSeries = z.object({
  bucketSeconds: z.number(),
  points: z.array(
    z.object({ t: z.string(), events: z.number(), ok: z.number(), failed: z.number() }),
  ),
});
export const publicEvents = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      eventType: z.string().nullable(),
      receivedAt: z.string(),
      deliveries: z.array(
        z.object({
          endpoint: z.string(),
          status: z.string(),
          attemptCount: z.number(),
          attemptLimit: z.number(),
        }),
      ),
    }),
  ),
});

/** Public routes need no key, and none is ever sent: this is what visitors call. */
export async function publicApi<S extends z.ZodType>(schema: S, path: string): Promise<z.infer<S>> {
  const res = await fetch(`/api/v1/public${path}`);
  const json: unknown = await res.json();
  if (!res.ok) {
    const e = errorBody.safeParse(json);
    throw apiError(res.status, e);
  }
  return schema.parse(json);
}

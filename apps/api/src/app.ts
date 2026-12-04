import { randomUUID } from 'node:crypto';
import {
  AppError,
  ERROR_CODES,
  decryptSecret,
  extractEventType,
  verifyWebhook,
  type Config,
  type DeliveryId,
  type SourceId,
  type Queue,
} from '@webhook-lab/core';
import {
  findSourceByIngestKey,
  ingestEvent,
  markOutboxPublished,
  pingDatabase,
  withTx,
} from '@webhook-lab/db';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import type pg from 'pg';
import { createAuthenticator } from './auth';
import { createApiMetrics, type ApiMetrics } from './metrics';
import { buildOpenApi, registerRoutes } from './route';
import { apiKeyRoutes } from './routes/api-keys';
import { inspectionRoutes } from './routes/inspection';
import { managementRoutes } from './routes/management';
import { publicRoutes } from './routes/public';
import { registerWeb } from './web';

/** Allowlist only: signature headers and credentials are never stored (rules §3.19). */
const STORED_HEADERS = [
  'content-type',
  'user-agent',
  'webhook-id',
  'webhook-timestamp',
  'webhook-event-type',
];
const ALLOWED_CONTENT_TYPES = [
  'application/json',
  'application/x-www-form-urlencoded',
  'application/octet-stream',
  'text/',
];

export interface AppDeps {
  readonly pool: pg.Pool;
  readonly queue: Queue;
  readonly encryptionKey: Buffer;
  readonly apiKeyPepper: string;
  readonly metrics?: ApiMetrics;
  /** Requests per minute: ingest is limited per ingest key, management and public per client address. */
  readonly limits?: { ingest: number; management: number; public?: number };
  /** Sources shown by the unauthenticated /public routes. Empty (default) disables them. */
  readonly publicSourceIds?: readonly SourceId[];
  /** Built dashboard directory, served at / (hashed assets immutable, index.html revalidated). */
  readonly webRoot?: string;
  /** True behind a reverse proxy that sets x-forwarded-for, so req.ip is the real client. */
  readonly trustProxy?: boolean;
  readonly config: Pick<
    Config,
    | 'LOG_LEVEL'
    | 'INGRESS_BODY_LIMIT_BYTES'
    | 'DELIVERY_MAX_ATTEMPTS'
    | 'ALLOW_PRIVATE_DESTINATIONS'
  >;
  /** Tests capture log lines here. */
  readonly logStream?: { write(line: string): void };
}

function parseJson(body: Buffer): unknown {
  // jsonb cannot hold \u0000; keep raw_body and store no parsed copy.
  const text = body.toString('utf8');
  if (text.includes('\\u0000')) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const error = (code: string, requestId: string) => ({ error: { code, requestId } });

export function buildApp({
  pool,
  queue,
  encryptionKey,
  apiKeyPepper,
  config,
  logStream,
  metrics = createApiMetrics(),
  limits = { ingest: 600, management: 300 },
  publicSourceIds = [],
  webRoot,
  trustProxy = false,
}: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: ['req.headers.authorization', 'req.headers["webhook-signature"]'],
      // The ingest key is a capability: the URL is never logged.
      serializers: { req: (r: { method?: string }) => ({ method: r.method ?? 'UNKNOWN' }) },
      ...(logStream ? { stream: logStream } : {}),
    },
    trustProxy,
    bodyLimit: config.INGRESS_BODY_LIMIT_BYTES,
    genReqId: () => randomUUID(),
  });

  void app.register(rateLimit, {
    global: false,
    errorResponseBuilder: () => ({ statusCode: 429, code: 'RATE_LIMITED' }),
  });

  if (webRoot !== undefined) registerWeb(app, webRoot);

  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      const body = {
        error: {
          code: err.code,
          requestId: req.id,
          ...(err.details === undefined ? {} : { details: err.details }),
        },
      };
      return reply.code(ERROR_CODES[err.code]).send(body);
    }
    const status =
      typeof err === 'object' &&
      err !== null &&
      'statusCode' in err &&
      typeof err.statusCode === 'number'
        ? err.statusCode
        : 500;
    if (status === 429) {
      return reply.code(429).send(error('RATE_LIMITED', req.id));
    }
    if (status === 413) return reply.code(413).send(error('PAYLOAD_TOO_LARGE', req.id));
    if (status < 500) return reply.code(status).send(error('BAD_REQUEST', req.id));
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send(error('INTERNAL', req.id));
  });

  // Routes are added after the rate-limit plugin has loaded, or its per-route config is ignored.
  app.after(() => {
    const routes = [
      ...managementRoutes({ pool, encryptionKey, config }),
      ...inspectionRoutes({ pool, queue, config }),
      ...apiKeyRoutes({ pool, pepper: apiKeyPepper }),
    ];
    registerRoutes(app, routes, createAuthenticator(pool, apiKeyPepper), {
      max: limits.management,
      timeWindow: '1 minute',
    });
    const publicList = publicSourceIds.length > 0 ? publicRoutes(pool, publicSourceIds) : [];
    registerRoutes(app, publicList, () => Promise.resolve('public'), {
      max: limits.public ?? 120,
      timeWindow: '1 minute',
    });
    app.addHook('onSend', (req, reply, payload, done) => {
      if (req.routeOptions.url?.startsWith('/api/v1/public/') === true) {
        void reply.header('cache-control', 'public, max-age=5');
      }
      done(null, payload);
    });
    const openapi = buildOpenApi([...routes, ...publicList]);
    app.get('/api/v1/openapi.json', () => openapi);

    app.addHook('onResponse', (req, reply, done) => {
      metrics.duration
        .labels(req.method, req.routeOptions.url ?? 'unmatched', String(reply.statusCode))
        .observe(reply.elapsedTime / 1000);
      done();
    });

    app.get('/api/v1/health/live', () => ({ status: 'ok' }));
    app.get('/api/v1/health/ready', async (req, reply) => {
      try {
        await pingDatabase(pool);
        return { status: 'ok' };
      } catch (e: unknown) {
        req.log.error({ err: e }, 'readiness check failed');
        return reply.code(503).send({ status: 'unavailable' });
      }
    });

    const ingestLimit = {
      config: {
        rateLimit: {
          max: limits.ingest,
          timeWindow: '1 minute',
          keyGenerator: (req: { params: unknown; ip: string }) =>
            typeof req.params === 'object' && req.params !== null && 'ingestKey' in req.params
              ? String(req.params.ingestKey)
              : req.ip,
        },
      },
    };
    app.post<{ Params: { ingestKey: string } }>(
      '/api/v1/ingest/:ingestKey',
      ingestLimit,
      async (req, reply) => {
        const contentType = req.headers['content-type'];
        if (contentType && !ALLOWED_CONTENT_TYPES.some((t) => contentType.startsWith(t))) {
          metrics.ingest.inc({ result: 'unsupported_media_type' });
          return reply.code(415).send(error('UNSUPPORTED_MEDIA_TYPE', req.id));
        }
        const source = await findSourceByIngestKey(pool, req.params.ingestKey);
        if (!source) {
          metrics.ingest.inc({ result: 'source_not_found' });
          return reply.code(404).send(error('SOURCE_NOT_FOUND', req.id));
        }

        const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const headers: Record<string, string> = {};
        for (const name of STORED_HEADERS) {
          const v = req.headers[name];
          if (typeof v === 'string') headers[name] = v;
        }

        const signed = source.verify_secret_encrypted !== null;
        if (source.verify_secret_encrypted !== null) {
          const secrets = [decryptSecret(source.verify_secret_encrypted, encryptionKey)];
          if (source.previous_valid && source.previous_verify_secret_encrypted !== null) {
            secrets.push(decryptSecret(source.previous_verify_secret_encrypted, encryptionKey));
          }
          const check = verifyWebhook({
            secrets,
            headers: {
              'webhook-id': headers['webhook-id'],
              'webhook-timestamp': headers['webhook-timestamp'],
              'webhook-signature':
                typeof req.headers['webhook-signature'] === 'string'
                  ? req.headers['webhook-signature']
                  : undefined,
            },
            body: raw,
            nowSec: Math.floor(Date.now() / 1000),
          });
          if (!check.ok) {
            metrics.ingest.inc({ result: 'invalid_signature' });
            return reply.code(401).send(error('INVALID_SIGNATURE', req.id));
          }
        }

        const payload = contentType?.includes('json') === true ? parseJson(raw) : undefined;
        const result = await withTx(pool, (tx) =>
          ingestEvent(tx, {
            sourceId: source.id,
            externalEventId: signed ? headers['webhook-id'] : undefined,
            rawBody: raw,
            contentType,
            payload,
            eventType: extractEventType(headers, payload),
            headers,
            requestId: req.id,
            attemptLimit: config.DELIVERY_MAX_ATTEMPTS,
          }),
        );
        metrics.ingest.inc({ result: result.kind });
        if (result.kind === 'duplicate') {
          return reply.code(200).send({ eventId: result.eventId, duplicate: true });
        }

        // After commit: the fast path. A failed enqueue is logged; the outbox dispatcher and the
        // sweeper recover it (ingest step 6).
        const published: DeliveryId[] = [];
        for (const id of result.deliveryIds) {
          try {
            await queue.enqueue(id);
            published.push(id);
          } catch (e: unknown) {
            req.log.error({ err: e, deliveryId: id }, 'enqueue failed after commit');
          }
        }
        await markOutboxPublished(pool, published).catch(() => undefined); // a miss only duplicates a job
        return reply.code(202).send({ eventId: result.eventId });
      },
    );
  });

  return app;
}

import {
  decryptSecret,
  extractEventType,
  verifyWebhook,
  type Config,
  type Queue,
} from '@webhook-lab/core';
import { dailyEventsAllowed, findSourceByIngestKey, ingestEvent, withTx } from '@webhook-lab/db';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { DAILY_LIMIT_RETRY_SECONDS, errorBody } from './error-handler';
import type { ApiMetrics } from './metrics';
import { publishDeliveries } from './publish';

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

export function registerIngest(
  app: FastifyInstance,
  d: {
    readonly pool: pg.Pool;
    readonly queue: Queue;
    readonly encryptionKey: Buffer;
    readonly config: Pick<Config, 'DELIVERY_MAX_ATTEMPTS' | 'LIMIT_EVENTS_PER_DAY'>;
    readonly metrics: ApiMetrics;
    readonly limit: number;
  },
): void {
  const { pool, queue, encryptionKey, config, metrics } = d;
  const ingestLimit = {
    config: {
      rateLimit: {
        max: d.limit,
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
        return reply.code(415).send(errorBody('UNSUPPORTED_MEDIA_TYPE', req.id));
      }
      const source = await findSourceByIngestKey(pool, req.params.ingestKey);
      if (!source) {
        metrics.ingest.inc({ result: 'source_not_found' });
        return reply.code(404).send(errorBody('SOURCE_NOT_FOUND', req.id));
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
          return reply.code(401).send(errorBody('INVALID_SIGNATURE', req.id));
        }
      }

      if (!(await dailyEventsAllowed(pool, source.id, config.LIMIT_EVENTS_PER_DAY))) {
        metrics.ingest.inc({ result: 'daily_limit' });
        return reply
          .code(429)
          .header('retry-after', DAILY_LIMIT_RETRY_SECONDS)
          .send(errorBody('DAILY_LIMIT_REACHED', req.id));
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

      await publishDeliveries({ pool, queue, log: req.log }, result.deliveryIds);
      return reply.code(202).send({ eventId: result.eventId });
    },
  );
}

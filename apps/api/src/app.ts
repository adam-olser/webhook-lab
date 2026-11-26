import { randomUUID } from 'node:crypto';
import { extractEventType, type Config, type Queue } from '@webhook-lab/core';
import { ingestEvent, withTx } from '@webhook-lab/db';
import Fastify, { type FastifyInstance } from 'fastify';
import type pg from 'pg';

/** Allowlist only: signature headers and credentials are never stored (rules §3.19). */
const STORED_HEADERS = [
  'content-type',
  'user-agent',
  'webhook-id',
  'webhook-timestamp',
  'webhook-event-type',
];

export interface AppDeps {
  readonly pool: pg.Pool;
  readonly queue: Queue;
  readonly config: Pick<Config, 'LOG_LEVEL' | 'INGRESS_BODY_LIMIT_BYTES' | 'DELIVERY_MAX_ATTEMPTS'>;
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

export function buildApp({ pool, queue, config }: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: ['req.headers.authorization', 'req.headers["webhook-signature"]'],
      serializers: {
        req: (r: { method?: string }) => ({ method: r.method ?? 'UNKNOWN' }),
      },
    },
    bodyLimit: config.INGRESS_BODY_LIMIT_BYTES,
    // The ingest key is a capability: never log the URL.
    genReqId: () => randomUUID(),
  });

  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });

  app.get('/api/v1/health/live', () => ({ status: 'ok' }));

  app.post<{ Params: { ingestKey: string } }>('/api/v1/ingest/:ingestKey', async (req, reply) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const contentType = req.headers['content-type'];
    const payload = contentType?.includes('json') === true ? parseJson(raw) : undefined;
    const headers: Record<string, string> = {};
    for (const name of STORED_HEADERS) {
      const v = req.headers[name];
      if (typeof v === 'string') headers[name] = v;
    }

    const result = await withTx(pool, (tx) =>
      ingestEvent(tx, {
        ingestKey: req.params.ingestKey,
        rawBody: raw,
        contentType,
        payload,
        eventType: extractEventType(headers, payload),
        headers,
        requestId: req.id,
        attemptLimit: config.DELIVERY_MAX_ATTEMPTS,
      }),
    );
    if (result.kind === 'source_not_found') {
      return reply.code(404).send({ error: { code: 'SOURCE_NOT_FOUND', requestId: req.id } });
    }

    // After commit: a failed enqueue is logged, the sweeper recovers (ingest step 6).
    for (const id of result.deliveryIds) {
      try {
        await queue.enqueue(id);
      } catch (e: unknown) {
        req.log.error({ err: e, deliveryId: id }, 'enqueue failed after commit');
      }
    }
    return reply.code(202).send({ eventId: result.eventId });
  });

  return app;
}

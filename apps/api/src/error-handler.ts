import { AppError, ERROR_CODES } from '@webhook-lab/core';
import type { FastifyInstance } from 'fastify';

export const errorBody = (code: string, requestId: string) => ({ error: { code, requestId } });

export function registerErrorHandler(app: FastifyInstance): void {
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
      return reply.code(429).send(errorBody('RATE_LIMITED', req.id));
    }
    if (status === 413) return reply.code(413).send(errorBody('PAYLOAD_TOO_LARGE', req.id));
    if (status < 500) return reply.code(status).send(errorBody('BAD_REQUEST', req.id));
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send(errorBody('INTERNAL', req.id));
  });
}

import { AppError } from '@webhook-lab/core';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

const empty = z.object({});
type Empty = typeof empty;

export interface RouteSpec<
  P extends z.ZodType,
  Q extends z.ZodType,
  B extends z.ZodType,
  R extends z.ZodType,
> {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Relative to /api/v1, Fastify syntax (`/sources/:id`). */
  readonly path: string;
  readonly summary: string;
  readonly params?: P;
  readonly query?: Q;
  readonly body?: B;
  /** Omit for 204 No Content. */
  readonly response?: R;
  readonly status?: number;
  readonly handler: (c: {
    params: z.output<P>;
    query: z.output<Q>;
    body: z.output<B>;
    userId: string;
    req: FastifyRequest;
  }) => Promise<z.output<R>>;
}

export interface Route {
  readonly method: string;
  readonly path: string;
  readonly summary: string;
  readonly params: z.ZodType;
  readonly query: z.ZodType;
  readonly body: z.ZodType | undefined;
  readonly response: z.ZodType | undefined;
  readonly status: number;
  readonly run: (req: FastifyRequest, userId: string) => Promise<unknown>;
}

function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const r = schema.safeParse(value);
  if (!r.success)
    throw new AppError(
      'VALIDATION_ERROR',
      r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  return r.data;
}

/** The JSON parser keeps raw bytes for ingest; management routes parse them here. */
function jsonBody(body: unknown): unknown {
  if (!Buffer.isBuffer(body)) return body;
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw new AppError('VALIDATION_ERROR', [{ path: '', message: 'body is not valid JSON' }]);
  }
}

export function defineRoute<
  P extends z.ZodType = Empty,
  Q extends z.ZodType = Empty,
  B extends z.ZodType = Empty,
  R extends z.ZodType = z.ZodVoid,
>(spec: RouteSpec<P, Q, B, R>): Route {
  const params = spec.params ?? empty;
  const query = spec.query ?? empty;
  return {
    method: spec.method,
    path: spec.path,
    summary: spec.summary,
    params,
    query,
    body: spec.body,
    response: spec.response,
    status: spec.status ?? (spec.response ? 200 : 204),
    run: async (req, userId) => {
      // Rows are already Zod-parsed in the db layer (T5); the response schema documents them.
      return spec.handler({
        params: parse((spec.params ?? empty) as P, req.params),
        query: parse((spec.query ?? empty) as Q, req.query),
        body: spec.body
          ? parse(spec.body, jsonBody(req.body))
          : (jsonBody(undefined) as z.output<B>),
        userId,
        req,
      });
    },
  };
}

export function registerRoutes(
  app: FastifyInstance,
  routes: readonly Route[],
  authenticate: (req: FastifyRequest) => Promise<string>,
  rateLimit?: { max: number; timeWindow: string; byIp?: boolean },
): void {
  for (const r of routes) {
    app.route({
      method: r.method,
      url: `/api/v1${r.path}`,
      ...(rateLimit
        ? {
            config: {
              rateLimit: {
                max: rateLimit.max,
                timeWindow: rateLimit.timeWindow,
                // Public routes are keyed by address: a client-chosen header must not buy a new bucket.
                keyGenerator: (req: FastifyRequest) =>
                  rateLimit.byIp === true ? req.ip : (req.headers.authorization ?? req.ip),
              },
            },
          }
        : {}),
      handler: async (req, reply) => {
        const userId = await authenticate(req);
        const out = await r.run(req, userId);
        return r.status === 204 ? reply.code(204).send() : reply.code(r.status).send(out);
      },
    });
  }
}

/** OpenAPI 3.1 document generated from the same Zod schemas the routes validate with. */
export function buildOpenApi(routes: readonly Route[]): Record<string, unknown> {
  const js = (s: z.ZodType) => z.toJSONSchema(s, { io: 'output', unrepresentable: 'any' });
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of routes) {
    const url = `/api/v1${r.path}`.replace(/:(\w+)/g, '{$1}');
    const parameters: unknown[] = [];
    for (const [where, schema] of [
      ['path', r.params],
      ['query', r.query],
    ] as const) {
      const props = js(schema) as { properties?: Record<string, unknown>; required?: string[] };
      for (const [name, s] of Object.entries(props.properties ?? {})) {
        parameters.push({
          name,
          in: where,
          required: where === 'path' || (props.required ?? []).includes(name),
          schema: s,
        });
      }
    }
    (paths[url] ??= {})[r.method.toLowerCase()] = {
      summary: r.summary,
      parameters,
      ...(r.body
        ? {
            requestBody: {
              required: true,
              content: { 'application/json': { schema: js(r.body) } },
            },
          }
        : {}),
      responses: {
        [String(r.status)]: r.response
          ? { description: 'OK', content: { 'application/json': { schema: js(r.response) } } }
          : { description: 'No content' },
        default: {
          description: 'Error',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
        },
      },
      security: [{ bearerAuth: [] }],
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'Webhook Lab API', version: '0.1.0' },
    paths,
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } },
      schemas: {
        Error: {
          type: 'object',
          properties: {
            error: {
              type: 'object',
              properties: { code: { type: 'string' }, requestId: { type: 'string' }, details: {} },
              required: ['code', 'requestId'],
            },
          },
          required: ['error'],
        },
      },
    },
  };
}

import { randomUUID } from 'node:crypto';
import { type Config, type SourceId, type Queue } from '@webhook-lab/core';
import { pingDatabase } from '@webhook-lab/db';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import type pg from 'pg';
import { createAuthenticator } from './auth';
import { createApiMetrics, type ApiMetrics } from './metrics';
import { buildOpenApi, registerRoutes } from './route';
import { accountRoutes } from './routes/account';
import { apiKeyRoutes } from './routes/api-keys';
import { cliLoginRoutes } from './routes/cli-login';
import { authConfigRoute, registerLogout, sessionRoutes, type LoginOptions } from './routes/auth';
import { CLOSED_SIGNUP, registerGithubAuth, type SignupPolicy } from './routes/github-auth';
import { inspectionRoutes } from './routes/inspection';
import { testEventRoutes } from './routes/test-event';
import { managementRoutes } from './routes/management';
import { publicRoutes } from './routes/public';
import { registerErrorHandler } from './error-handler';
import type { GithubPort } from './github';
import { registerDemoReceiver } from './demo-receiver';
import { registerIngest } from './ingest';
import { registerSecurityHeaders } from './security-headers';
import { registerWeb } from './web';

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
  /** The site's own url. Without it browser session cookies are not accepted at all. */
  readonly publicUrl?: string;
  /** GitHub sign-in: the client (or a test double) and the OAuth app's id. Needs publicUrl. */
  readonly github?: { readonly port: GithubPort; readonly clientId: string };
  /** Whether an unknown GitHub account may make an account, and the checks it must pass. */
  readonly signup?: SignupPolicy;
  /** What the sign-in screen may offer. Defaults to the paste-a-key login only. */
  readonly login?: LoginOptions;
  /** Milliseconds since the epoch. Tests set it; production uses the real clock. */
  readonly clock?: () => number;
  readonly config: Pick<
    Config,
    | 'LOG_LEVEL'
    | 'INGRESS_BODY_LIMIT_BYTES'
    | 'DELIVERY_MAX_ATTEMPTS'
    | 'ALLOW_PRIVATE_DESTINATIONS'
    | 'LIMIT_SOURCES'
    | 'LIMIT_ENDPOINTS'
    | 'LIMIT_API_KEYS'
    | 'LIMIT_EVENTS_PER_DAY'
  >;
  /** Tests capture log lines here. */
  readonly logStream?: { write(line: string): void };
}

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
  publicUrl,
  github,
  signup = CLOSED_SIGNUP,
  login = { github: false, keyLogin: true },
  clock = Date.now,
}: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: [
        'req.headers.authorization',
        'req.headers["webhook-signature"]',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
      ],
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

  void app.register(cookie);

  if (webRoot !== undefined) registerWeb(app, webRoot);

  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });

  registerErrorHandler(app);
  registerSecurityHeaders(app);

  // Routes are added after the rate-limit plugin has loaded, or its per-route config is ignored.
  app.after(() => {
    const cli =
      publicUrl === undefined
        ? { open: [], signedIn: [] }
        : cliLoginRoutes({ pool, encryptionKey, pepper: apiKeyPepper, publicUrl, config, clock });
    const routes = [
      ...managementRoutes({ pool, encryptionKey, config }),
      ...cli.signedIn,
      ...inspectionRoutes({ pool, queue, config, clock }),
      ...testEventRoutes({ pool, queue, config, clock }),
      ...apiKeyRoutes({ pool, pepper: apiKeyPepper, config }),
      ...sessionRoutes({ pool, clock }),
      ...accountRoutes({ pool, config }),
    ];
    registerRoutes(
      app,
      routes,
      createAuthenticator(pool, apiKeyPepper, {
        ...(publicUrl === undefined ? {} : { publicUrl }),
        clock,
      }),
      {
        max: limits.management,
        timeWindow: '1 minute',
      },
    );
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
    const authPublic = [authConfigRoute(login), ...cli.open];
    registerRoutes(app, authPublic, () => Promise.resolve('public'), {
      max: limits.public ?? 120,
      timeWindow: '1 minute',
    });
    registerLogout(app, { pool, publicUrl });
    if (github !== undefined && publicUrl !== undefined)
      registerGithubAuth(app, {
        pool,
        github: github.port,
        clientId: github.clientId,
        publicUrl,
        metrics,
        clock,
        signup,
      });
    const openapi = buildOpenApi([...routes, ...publicList, ...authPublic]);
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

    registerIngest(app, { pool, queue, encryptionKey, config, metrics, limit: limits.ingest });
    registerDemoReceiver(app, { pool, encryptionKey, clock, limit: limits.public ?? 120 });
  });

  return app;
}

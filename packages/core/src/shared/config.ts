import { z } from 'zod';
import { Secret } from './crypto';
import { sourceIdSchema } from './ids';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
/** Compose passes an unset variable as an empty string; for these settings that means "not set". */
const blank = (v: unknown): unknown => (v === '' ? undefined : v);

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    METRICS_PORT: z.coerce.number().int().positive().default(9100),
    WORKER_METRICS_PORT: z.coerce.number().int().positive().default(9101),
    DATABASE_URL: z.url(),
    REDIS_URL: z.url(),
    API_KEY_HASH_SECRET: z.string().min(32),
    ENCRYPTION_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64'),
    /** Reserved: only `v1` exists, so there is no rotation yet. */
    ENCRYPTION_KEY_VERSION: z.string().default('v1'),
    LOG_LEVEL: z
      .enum(['silent', 'trace', 'debug', 'info', 'warn', 'error', 'fatal'])
      .default('info'),
    INGRESS_BODY_LIMIT_BYTES: z.coerce.number().int().positive().default(1_048_576),
    DELIVERY_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),
    DELIVERY_MAX_ATTEMPTS: z.coerce.number().int().positive().default(8),
    RETRY_BASE_MS: z.coerce.number().int().positive().default(30_000),
    RETRY_AFTER_MAX_MS: z.coerce.number().int().positive().default(3_600_000),
    RETENTION_DAYS: z.coerce.number().int().positive().default(30),
    ALLOW_PRIVATE_DESTINATIONS: bool.default(false),
    /** Set behind a reverse proxy so `req.ip` is the client, not the proxy. */
    TRUST_PROXY: bool.default(false),
    /** Directory of the built dashboard; the API serves it when set. */
    WEB_DIST_DIR: z.string().min(1).optional(),
    /** Comma-separated source ids whose aggregate stats the unauthenticated /public routes show. */
    PUBLIC_SOURCE_IDS: z
      .string()
      .default('')
      .transform((s) =>
        s
          .split(',')
          .map((v) => v.trim())
          .filter((v) => v !== ''),
      )
      .pipe(z.array(sourceIdSchema)),
    /** The OAuth app that signs the operator in. All-or-none with the secret and the public url. */
    GITHUB_CLIENT_ID: z.preprocess(blank, z.string().min(1).optional()),
    GITHUB_CLIENT_SECRET: z.preprocess(
      blank,
      z
        .string()
        .min(1)
        .transform((v) => new Secret(v))
        .optional(),
    ),
    /** The site's own url: the OAuth callback is built from it and it is the one Origin accepted. */
    PUBLIC_URL: z.preprocess(blank, z.url().optional()),
    /** Per-account caps (the operator account has none): what one account may hold and send. */
    LIMIT_SOURCES: z.coerce.number().int().positive().default(5),
    LIMIT_ENDPOINTS: z.coerce.number().int().positive().default(5),
    LIMIT_API_KEYS: z.coerce.number().int().positive().default(5),
    LIMIT_EVENTS_PER_DAY: z.coerce.number().int().positive().default(1000),
    /** `open` lets any GitHub account that passes the checks below make an account; `closed` only lets linked ones in. */
    SIGNUP: z.enum(['closed', 'open']).default('closed'),
    /** A GitHub account younger than this cannot sign up: a throwaway costs more to make. */
    SIGNUP_MIN_ACCOUNT_AGE_DAYS: z.coerce.number().int().min(0).default(30),
    /** No new account once there are this many in all, so the disk cannot be filled. */
    SIGNUP_MAX_ACCOUNTS: z.coerce.number().int().positive().default(200),
    /** New accounts one address may make in an hour (kept in memory, so a restart clears it). */
    SIGNUP_PER_ADDRESS_PER_HOUR: z.coerce.number().int().positive().default(5),
    /** How long an account with limits keeps its events (RETENTION_DAYS applies to the operator). */
    LIMIT_RETENTION_DAYS: z.coerce.number().int().positive().default(7),
    /** Whether the dashboard still offers "paste an API key". Switch off once GitHub login works. */
    ALLOW_KEY_LOGIN: bool.default(true),
  })
  .refine((c) => (c.GITHUB_CLIENT_ID === undefined) === (c.GITHUB_CLIENT_SECRET === undefined), {
    path: ['GITHUB_CLIENT_SECRET'],
    error: 'GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must be set together',
  })
  .refine((c) => c.GITHUB_CLIENT_ID === undefined || c.PUBLIC_URL !== undefined, {
    path: ['PUBLIC_URL'],
    error: 'PUBLIC_URL is required when GitHub login is configured',
  })
  .refine(
    (c) =>
      !(c.NODE_ENV === 'production' && c.PUBLIC_URL !== undefined) ||
      new URL(c.PUBLIC_URL).protocol === 'https:',
    { path: ['PUBLIC_URL'], error: 'PUBLIC_URL must be https in production' },
  )
  .refine((c) => !(c.NODE_ENV === 'production' && c.ALLOW_PRIVATE_DESTINATIONS), {
    path: ['ALLOW_PRIVATE_DESTINATIONS'],
    error: 'ALLOW_PRIVATE_DESTINATIONS is refused when NODE_ENV=production',
  });

export type Config = z.infer<typeof schema>;

/** The only place `process.env` is read (rules §3.17). Throws on invalid input. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  return schema.parse(env);
}

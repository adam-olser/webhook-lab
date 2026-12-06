import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const id = () =>
  uuid()
    .primaryKey()
    .default(sql`uuidv7()`);
const ts = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => ts('created_at').notNull().defaultNow();
const updatedAt = () => ts('updated_at').notNull().defaultNow();

export const users = pgTable('users', {
  id: id(),
  email: text().notNull().unique(),
  /** The operator's account: the per-account limits do not apply to it. */
  unlimited: boolean().notNull().default(false),
  createdAt: createdAt(),
});

export const apiKeys = pgTable('api_keys', {
  id: id(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id),
  name: text().notNull(),
  prefix: text().notNull().unique(),
  keyHash: text('key_hash').notNull(),
  lastUsedAt: ts('last_used_at'),
  revokedAt: ts('revoked_at'),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    /** SHA-256 of the cookie token. The token itself is never stored. */
    tokenHash: text('token_hash').notNull().unique(),
    /** A coarse label such as "Safari on macOS". Never the raw User-Agent, never an address. */
    deviceLabel: text('device_label'),
    createdAt: createdAt(),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
  },
  (t) => [index('sessions_user_idx').on(t.userId), index('sessions_expires_idx').on(t.expiresAt)],
);

/** Which user a provider account signs in as. Created by an operator, never by a login. */
export const userIdentities = pgTable(
  'user_identities',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    provider: text().notNull(),
    /** The provider's immutable id (GitHub's numeric id). */
    subject: text().notNull(),
    /** The login name at link time, for humans only. Never used to authorise anything. */
    label: text(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('user_identities_provider_subject_uq').on(t.provider, t.subject),
    index('user_identities_user_idx').on(t.userId),
    check('user_identities_provider_valid', sql`${t.provider} IN ('github')`),
  ],
);

export const sources = pgTable('sources', {
  id: id(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id),
  name: text().notNull(),
  ingestKey: text('ingest_key').notNull().unique(),
  verifySecretEncrypted: text('verify_secret_encrypted'),
  previousVerifySecretEncrypted: text('previous_verify_secret_encrypted'),
  previousSecretExpiresAt: ts('previous_secret_expires_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  archivedAt: ts('archived_at'),
});

export const endpoints = pgTable(
  'endpoints',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    name: text().notNull(),
    targetUrl: text('target_url').notNull(),
    signingSecretEncrypted: text('signing_secret_encrypted').notNull(),
    previousSigningSecretEncrypted: text('previous_signing_secret_encrypted'),
    previousSecretExpiresAt: ts('previous_secret_expires_at'),
    isActive: boolean('is_active').notNull().default(true),
    disabledReason: text('disabled_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: ts('archived_at'),
  },
  (t) => [check('endpoints_target_url_scheme', sql`${t.targetUrl} ~ '^https?://'`)],
);

export const subscriptions = pgTable(
  'subscriptions',
  {
    sourceId: uuid('source_id')
      .notNull()
      .references(() => sources.id),
    endpointId: uuid('endpoint_id')
      .notNull()
      .references(() => endpoints.id),
    eventTypeFilter: text('event_type_filter'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.sourceId, t.endpointId] })],
);

export const events = pgTable(
  'events',
  {
    id: id(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => sources.id),
    eventType: text('event_type'),
    externalEventId: text('external_event_id'),
    contentType: text('content_type'),
    rawBody: bytea('raw_body').notNull(),
    payload: jsonb(),
    headers: jsonb().notNull().default({}),
    requestId: text('request_id'),
    receivedAt: ts('received_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('events_source_external_id_uq')
      .on(t.sourceId, t.externalEventId)
      .where(sql`${t.externalEventId} IS NOT NULL`),
    index('events_source_received_idx').on(
      t.sourceId,
      t.receivedAt.desc().nullsFirst(),
      t.id.desc().nullsFirst(),
    ),
    index('events_received_idx').on(t.receivedAt.desc().nullsFirst(), t.id.desc().nullsFirst()),
  ],
);

export const deliveries = pgTable(
  'deliveries',
  {
    id: id(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id),
    endpointId: uuid('endpoint_id')
      .notNull()
      .references(() => endpoints.id),
    status: text().notNull().default('pending'),
    attemptCount: integer('attempt_count').notNull().default(0),
    attemptLimit: integer('attempt_limit').notNull(),
    pendingTrigger: text('pending_trigger').notNull().default('initial'),
    nextAttemptAt: ts('next_attempt_at').defaultNow(),
    lockedUntil: ts('locked_until'),
    lastError: text('last_error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('deliveries_event_endpoint_uq').on(t.eventId, t.endpointId),
    check(
      'deliveries_status_valid',
      sql`${t.status} IN ('pending','processing','succeeded','failed','cancelled')`,
    ),
    check('deliveries_trigger_valid', sql`${t.pendingTrigger} IN ('initial','retry','replay')`),
    check(
      'deliveries_processing_has_lease',
      sql`${t.status} <> 'processing' OR ${t.lockedUntil} IS NOT NULL`,
    ),
    check(
      'deliveries_pending_has_due_time',
      sql`${t.status} <> 'pending' OR ${t.nextAttemptAt} IS NOT NULL`,
    ),
    check(
      'deliveries_attempts_within_limit',
      sql`${t.attemptCount} >= 0 AND ${t.attemptCount} <= ${t.attemptLimit}`,
    ),
    // Each index below is justified by a plan in docs/perf/phase-7.md.
    index('deliveries_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} = 'pending'`),
    index('deliveries_lease_idx')
      .on(t.lockedUntil)
      .where(sql`${t.status} = 'processing'`),
    index('deliveries_endpoint_created_idx').on(
      t.endpointId,
      t.createdAt.desc().nullsFirst(),
      t.id.desc().nullsFirst(),
    ),
  ],
);

export const deliveryAttempts = pgTable(
  'delivery_attempts',
  {
    id: id(),
    deliveryId: uuid('delivery_id')
      .notNull()
      .references(() => deliveries.id),
    attemptNumber: integer('attempt_number').notNull(),
    trigger: text().notNull(),
    requestStartedAt: ts('request_started_at').notNull(),
    requestFinishedAt: ts('request_finished_at'),
    responseStatus: integer('response_status'),
    responseHeaders: jsonb('response_headers'),
    responseBodyExcerpt: text('response_body_excerpt'),
    errorCategory: text('error_category'),
    errorMessage: text('error_message'),
    durationMs: integer('duration_ms'),
  },
  (t) => [
    unique('delivery_attempts_number_uq').on(t.deliveryId, t.attemptNumber),
    check('delivery_attempts_trigger_valid', sql`${t.trigger} IN ('initial','retry','replay')`),
    check(
      'delivery_attempts_error_category_valid',
      sql`${t.errorCategory} IS NULL OR ${t.errorCategory} IN ('dns','connect','tls','timeout','blocked_ssrf','http')`,
    ),
  ],
);

export const outboxMessages = pgTable(
  'outbox_messages',
  {
    id: id(),
    messageType: text('message_type').notNull(),
    payload: jsonb().notNull(),
    createdAt: createdAt(),
    publishedAt: ts('published_at'),
  },
  (t) => [
    index('outbox_unpublished_idx')
      .on(t.createdAt)
      .where(sql`${t.publishedAt} IS NULL`),
  ],
);

/** A command-line login waiting for a person to approve it in the dashboard (RFC 8628 shaped). */
export const deviceCodes = pgTable('device_codes', {
  id: id(),
  /** SHA-256 of the secret the device polls with. */
  deviceHash: text('device_hash').notNull().unique(),
  /** What the person types: 8 characters, no dash. */
  userCode: text('user_code').notNull().unique(),
  /** What the device calls itself, shown to the person who approves. */
  deviceName: text('device_name').notNull(),
  /** Set when approved. */
  userId: uuid('user_id').references(() => users.id),
  /** The new API key, encrypted, until the device collects it once. */
  keyEncrypted: text('key_encrypted'),
  expiresAt: ts('expires_at').notNull(),
  createdAt: createdAt(),
});

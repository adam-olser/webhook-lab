# Webhook Lab — Plan v3

Supersedes v2. v3 folds in every finding from [review-of-v2.md](review-of-v2.md). How we build it lives in [architecture.md](architecture.md) (DDD, TDD, CI/CD), [rules.md](rules.md) (types, commits, codebase rules) and [overview.md](overview.md) (diagrams).

Webhook Lab is a backend learning project: receive webhooks through a **source**, store them, fan out to **endpoints** through **subscriptions**, deliver via background workers, record every **attempt**, replay on demand. Not a SaaS: no billing, teams, RBAC, interactive login, per-endpoint retry settings, or partitioning. A single seeded user with API keys.

Learning goals are unchanged from v2: schema and constraints, transactions and locking, leases and idempotency, retries and backoff, HMAC signing, SSRF defence, outbox, query plans, integration testing with real PostgreSQL and Redis.

## 1. What changed from v2

| # | v2 problem | v3 decision |
|---|---|---|
| 1 | Backoff base 1 s: window about 2 minutes, "1 h cap" never reached | `RETRY_BASE_MS=30000`; 8 attempts span about 64 minutes at most; cap 1 h |
| 2 | Replay kept `attempt_count`, so a replayed delivery was instantly "exhausted" | `deliveries.attempt_limit`; replay sets `attempt_limit = attempt_count + DELIVERY_MAX_ATTEMPTS` |
| 3 | Lease takeover had no limit: a poison payload looped forever | Claim requires `attempt_count < attempt_limit`; a separate guarded statement fails the exhausted delivery |
| 4 | SSRF `connect.lookup` is skipped for IP-literal hosts; `all: true` form unhandled | Check the URL host (literal or resolved) before connecting, plus the lookup check; test both lookup forms |
| 5 | "Catch the unique violation" aborts the transaction | `INSERT … ON CONFLICT DO NOTHING RETURNING id`, then select the existing row |
| 6 | Deterministic BullMQ job IDs can silently block the sweeper | Sweeper uses unique job IDs; the claim is the guard; handlers never throw for expected failures |
| 7 | Ingest key called "not a secret" but is the only auth on unsigned sources | Capability URL: redacted from logs; `external_event_id` trusted only from signed sources |
| 8 | Secret rotation had no schema | `previous_*_secret_encrypted` + `previous_secret_expires_at` on sources and endpoints |
| 9 | `request_id` tracing contradicted "jobs carry only deliveryId" | `events.request_id`; the worker reads it from the event |
| 10 | Worker has no HTTP surface but owns delivery metrics | Worker exposes `/metrics` on its own port; API `/metrics` on a separate internal port |
| 11 | Enqueue failure after commit unspecified | Log, still return `202`, sweeper recovers |
| 12 | `\u0000` in valid JSON breaks the `jsonb` insert | Store `payload = NULL`, keep `raw_body` |
| 13 | Claim ignored endpoint state | Worker checks `is_active` / `archived_at` right after the claim; cancels the delivery if inactive |
| 14 | Attempt `trigger` had no source | `deliveries.pending_trigger` (`initial`/`retry`/`replay`), returned by the claim |
| 15 | Missing `CHECK` and defaults | `CHECK (status <> 'pending' OR next_attempt_at IS NOT NULL)`; defaults `status='pending'`, `next_attempt_at=now()` |
| 16 | Sweeper `FOR UPDATE SKIP LOCKED` released at commit, so it did nothing | Dropped in the sweeper (claim decides). Kept in the outbox dispatcher, where the transaction spans the enqueue |
| 17 | Outbox delayed jobs had no delay | Dispatcher computes the delay from `deliveries.next_attempt_at` |
| 18 | `Retry-After` above the max fell back to backoff (earlier than asked) | Clamp to `RETRY_AFTER_MAX_MS` |
| 19 | Response capture left the socket held | Cancel the body stream after 4 KB |
| 20 | Event-type filter extraction undefined | Order: `webhook-event-type` header, then `$.type` in a JSON payload; filter is an exact match |

## 2. Stack

TypeScript (strict), Node 24 (pinned in `.nvmrc`), Fastify, PostgreSQL 18 (`uuidv7()`), Drizzle ORM + drizzle-kit (`generate`/`migrate`, never `push`), Redis 8 + BullMQ (`noeviction`, AOF), `undici` for outbound HTTP, Zod, Pino, `prom-client`, React + TanStack Query, Vitest + fast-check + Testcontainers, pnpm workspaces, GitHub Actions. Packages: `core` (domain, app, shared) and `db`; apps: `api`, `worker`, `web`.

PostgreSQL 19 was reported released in the v2 plan; pin 18 and treat 19 as an upgrade exercise.

## 3. Data model

Conventions: `uuid DEFAULT uuidv7()` keys; `timestamptz NOT NULL DEFAULT now()`; `updated_at` by trigger; status as `text` + `CHECK`; scheduling times from the database clock; soft delete with `archived_at`.

- **users**: `id`, `email` unique, `created_at`.
- **api_keys**: `id`, `user_id`, `name`, `prefix` unique, `key_hash` (HMAC-SHA256 with `API_KEY_HASH_SECRET`), `last_used_at`, `revoked_at`, `created_at`. Lookup by prefix, `timingSafeEqual`.
- **sources**: `id`, `user_id`, `name`, `ingest_key` unique, `verify_secret_encrypted`, `previous_verify_secret_encrypted`, `previous_secret_expires_at`, timestamps, `archived_at`.
- **endpoints**: `id`, `user_id`, `name`, `target_url` (`CHECK ~ '^https?://'`), `signing_secret_encrypted`, `previous_signing_secret_encrypted`, `previous_secret_expires_at`, `is_active`, `disabled_reason`, timestamps, `archived_at`.
- **subscriptions**: PK `(source_id, endpoint_id)`, `event_type_filter` (null = all), `created_at`.
- **events**: `id`, `source_id`, `event_type`, `external_event_id`, `content_type`, `raw_body bytea`, `payload jsonb` (null for non-JSON or unrepresentable), `headers jsonb` (allowlist), `request_id`, `received_at`. Partial unique `(source_id, external_event_id) WHERE external_event_id IS NOT NULL`.
- **deliveries**: `id` (= `webhook-id`), `event_id`, `endpoint_id`, `status` (`pending|processing|succeeded|failed|cancelled`), `attempt_count`, `attempt_limit`, `pending_trigger`, `next_attempt_at`, `locked_until`, `last_error`, timestamps. `UNIQUE (event_id, endpoint_id)`; `CHECK (status <> 'processing' OR locked_until IS NOT NULL)`; `CHECK (status <> 'pending' OR next_attempt_at IS NOT NULL)`; `CHECK (attempt_count >= 0 AND attempt_count <= attempt_limit)`.
- **delivery_attempts**: `id`, `delivery_id`, `attempt_number` (`UNIQUE (delivery_id, attempt_number)`), `trigger`, `request_started_at`, `request_finished_at`, `response_status`, `response_headers` (allowlist), `response_body_excerpt` (4 KB), `error_category` (`dns|connect|tls|timeout|blocked_ssrf|http`), `error_message`, `duration_ms`.
- **outbox_messages** (Phase 6): `id`, `message_type`, `payload`, `created_at`, `published_at`; partial index on `created_at WHERE published_at IS NULL`.

Both secrets are encrypted with AES-256-GCM (`v1:<iv>:<tag>:<ciphertext>`), not hashed, because HMAC needs the original value.

## 4. API (all under `/api/v1`, Bearer API key except ingress)

Sources and subscriptions (`POST/GET/PATCH/DELETE`, `PUT/DELETE …/subscriptions/:endpointId`), endpoints (CRUD, `rotate-secret`, archive cancels pending deliveries), ingress `POST /ingest/:ingestKey`, inspection (`/events`, `/events/:id`, `/events/:id/deliveries`, `/deliveries`, `/deliveries/:id`, `/deliveries/:id/attempts`, `POST /deliveries/:id/replay`), `/stats`, `/health/live`, `/health/ready`, `/metrics` on an internal port. One error shape with stable codes and `requestId`; cursor pagination on `(received_at, id)` (default 50, max 200); every route has Zod schemas rendered to OpenAPI; secrets returned once.

Ingress responses: `202 {eventId}`, `200 {eventId, duplicate: true}`, `401`, `404`, `413`, `415`, `429`.

## 5. Ingress pipeline

1. Find source by `ingest_key` (`404` if missing or archived).
2. Read the body as a Buffer; enforce `INGRESS_BODY_LIMIT_BYTES`; content-type allowlist (`415`).
3. If the source has a verify secret: Standard Webhooks check over the raw bytes, accept any of several signatures (rotation), 5 minute tolerance.
4. Parse JSON into `payload` when applicable; any parse or `jsonb` failure leaves `payload = NULL`.
5. One transaction: `INSERT … ON CONFLICT DO NOTHING RETURNING id` (no row: select existing, respond `200 duplicate`); match subscriptions; insert deliveries (`pending`, `next_attempt_at = now()`, `attempt_limit = DELIVERY_MAX_ATTEMPTS`, `pending_trigger = 'initial'`); Phase 6 adds outbox rows.
6. After commit: enqueue each delivery. Failure is logged, not surfaced.
7. Respond only after the commit.

`external_event_id` is taken from `webhook-id` only when the source is signed.

## 6. Delivery semantics

**State machine:** see [architecture.md](architecture.md) §1.3 and the diagram in [overview.md](overview.md). Summary: `pending → processing → succeeded | pending (retry) | failed`, `pending → cancelled`, and `replay` returns any finished delivery to `pending`.

**Claim (guarded, one statement):**

```sql
UPDATE deliveries
SET status = 'processing',
    locked_until = now() + interval '60 seconds',
    attempt_count = attempt_count + 1,
    updated_at = now()
WHERE id = $1
  AND attempt_count < attempt_limit
  AND ( (status = 'pending' AND next_attempt_at <= now())
     OR (status = 'processing' AND locked_until < now()) )
RETURNING attempt_count, pending_trigger;
```

If no row is returned, run the exhaustion statement:

```sql
UPDATE deliveries
SET status = 'failed', next_attempt_at = NULL, locked_until = NULL,
    last_error = 'attempt limit reached', updated_at = now()
WHERE id = $1
  AND attempt_count >= attempt_limit
  AND ( (status = 'pending' AND next_attempt_at <= now())
     OR (status = 'processing' AND locked_until < now()) );
```

If neither matches, someone else holds the delivery or it is not due: finish the job.

**Record (one transaction):** insert the attempt row, then update the delivery `WHERE id = $1 AND status = 'processing' AND attempt_count = $n`. Zero rows: another worker took over; log and stop.

**Retry policy:** `RETRY_BASE_MS=30000`, cap 1 h, jitter 0.8–1.0, `DELIVERY_MAX_ATTEMPTS=8`. Nominal delays: 30 s, 1, 2, 4, 8, 16, 32 minutes (total about 63 minutes, before jitter).

| Result | Action |
|---|---|
| 2xx | `succeeded` |
| 3xx | failure (never followed), retryable, warn |
| 408, 429, 5xx | retryable |
| 410 | `failed`, endpoint deactivated (`gone_410`) |
| other 4xx | permanent, `failed` |
| DNS, connect, TLS, timeout | retryable |
| SSRF block | permanent, `failed` |

`Retry-After` (seconds or HTTP date) on 429/503: used when in the future, clamped to `RETRY_AFTER_MAX_MS`.

**Replay:** allowed from `succeeded`, `failed`, `cancelled`; `409` from `pending`/`processing`. Same row, same `webhook-id`: `status='pending'`, `next_attempt_at=now()`, `pending_trigger='replay'`, `attempt_limit = attempt_count + DELIVERY_MAX_ATTEMPTS`.

**Queue:** one BullMQ queue, jobs `{ deliveryId }`, `attempts: 1`, delayed jobs for retries. Worker connection `maxRetriesPerRequest: null`. Job handlers record expected failures as outcomes and do not throw. The sweeper (every 30 s) selects due or expired deliveries and enqueues them with unique job IDs; the claim decides.

**Guarantees:** at-least-once. Every send carries the stable `webhook-id` and `Idempotency-Key`. Never claim exactly-once.

## 7. Security

- **SSRF, layered:** (1) static URL checks at create/update (scheme, credentials, literal IPs in blocked ranges); (2) at send time, check the URL host if it is an IP literal, then use an undici `Agent` whose `connect.lookup` resolves, rejects blocked addresses, and supports both the single-address and `all: true` callback forms; (3) `redirect: 'manual'`; (4) `ALLOW_PRIVATE_DESTINATIONS` refused in production. IP classification uses `node:net` `BlockList` over loopback, RFC 1918, link-local (including `169.254.169.254`), CGNAT, `0.0.0.0/8`, multicast, ULA, and IPv4-mapped forms.
- Keyed hashes for API keys; AES-256-GCM for secrets; Pino `redact` for secrets, signature headers, `Authorization`, and the ingest key in URLs; allowlisted header storage only.
- Rate limits on ingress (per ingest key) and management routes; constant-time comparisons; 5-minute timestamp tolerance.
- Outbound HTTP only through `apps/worker/src/http`.

## 8. Phases

Each phase ends with working code, tests, CI green, and a note in `docs/learning-log.md`.

| Phase | Scope | Done when |
|---|---|---|
| A | ADRs, glossary | `docs/decisions/` committed |
| 0 | Workspace, strict TS, lint, architecture rules, Vitest projects, Testcontainers helper, compose, config schema, CI, entry points | fresh clone runs the documented commands; CI green including one Testcontainers test |
| C | Walking skeleton | one e2e test: ingest, delivery, attempt, `succeeded` |
| 1 | Schema, constraints, trigger, seed, five SQL exercises | every constraint has a rejecting test |
| 2 | Management API, auth, OpenAPI, pagination | routes documented; `inject` tests for success and failure |
| 3 | Ingress hardening, signatures, dedupe, rollback test | tests 6, 8, 11, 13, 14 pass |
| 4 | Worker, signing, SSRF agent, leases | test 4, 5, 12 pass; ingress returns fast |
| 5 | Retries, backoff, sweeper, replay, 3 workers | tests 1, 2, 3, 7, 9, 10 pass; crash-point matrix passes |
| 6 | Outbox | Redis-down and crash-point tests pass |
| 7 | 1M-row plans, indexes, retention | each index justified by a plan |
| 8 | Dashboard | follow an event to its last attempt; replay from the UI |
| 9 | Metrics, deploy, docs, demo | smoke test passes in the deployed environment |

Numbered tests refer to the list in [architecture.md](architecture.md) §4.3.

## 9. Environment variables

```text
NODE_ENV, PORT, METRICS_PORT, DATABASE_URL, REDIS_URL,
API_KEY_HASH_SECRET, ENCRYPTION_KEY (32 bytes base64), ENCRYPTION_KEY_VERSION=v1, LOG_LEVEL,
INGRESS_BODY_LIMIT_BYTES=1048576, DELIVERY_TIMEOUT_MS=15000, DELIVERY_MAX_ATTEMPTS=8,
RETRY_BASE_MS=30000, RETRY_AFTER_MAX_MS=3600000, RETENTION_DAYS=30,
ALLOW_PRIVATE_DESTINATIONS=false   # refused when NODE_ENV=production
```

All validated by one Zod schema at startup; the process exits on failure.

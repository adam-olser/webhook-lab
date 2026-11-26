# Webhook Lab — Architecture, DDD, TDD and CI/CD plan (pre-implementation)

Companion to `webhook-lab-plan.md` (v2) and `webhook-lab-plan-review.md`. This document fixes *how* we build it. It assumes the v2 product scope and folds in the review fixes.

## 0. Ground rules

- **DDD-lite.** Delivery is the only real domain, so only it gets the full layered treatment. Everything else is plain routes/service/repository. No event sourcing, no CQRS buses, no DI container, no generic `Repository<T>`, no in-memory domain-event dispatcher. The outbox is the only "event" mechanism.
- **Pure core, thin shell.** Decisions (state transitions, retry classification, signature checks, IP policy) are pure functions. I/O lives in adapters. This is what makes TDD fast.
- **PostgreSQL owns state** (v2 rule, unchanged). The DB clock owns scheduling; domain functions take `now` as input only for pure calculations such as backoff.
- **Real DB in every test that checks SQL.** Fakes only for Clock, Random, Queue, and HttpSender.
- **Outside-in.** A walking skeleton goes green in CI first; then we thicken slice by slice with inner TDD loops.

## 1. Domain model (DDD)

### 1.1 Ubiquitous language

| Term | Meaning |
|---|---|
| Source | Ingress configuration; owns an ingest URL |
| Event | Immutable record of one received request (raw bytes + parsed copy) |
| Endpoint | Delivery destination; owns a signing secret |
| Subscription | Source → Endpoint link with an optional event-type filter |
| Delivery | One logical task: deliver one Event to one Endpoint. Stable `webhook-id` |
| Attempt | One HTTP send for a Delivery. Append-only |
| Claim / Lease | Conditional update that gives one worker the right to attempt a Delivery until `locked_until` |
| Replay | Return a finished Delivery to `pending` with a fresh attempt budget |
| Outcome | Classified result of an Attempt: `Success`, `Retryable`, `Permanent`, `EndpointGone`, `Blocked` |

### 1.2 Bounded contexts

| Context | Type | Owns | Treatment |
|---|---|---|---|
| **Delivery** | **Core** | deliveries, delivery_attempts, retry policy, lease, sweeper, replay | Full `domain/` + `app/` split, pure state machine, property tests |
| **Ingestion** | Supporting | sources, events, signature verification, dedupe, fan-out trigger | `domain/` for signature and event-type extraction; use case runs one transaction |
| **Routing** | Supporting | endpoints, subscriptions, target-URL and IP policy, secrets | Small `domain/` (URL and IP policy); CRUD otherwise |
| **Identity** | Generic | users, api_keys | routes + service + repo |
| **Inspection** | Read side | list/filter/stats queries, cursor pagination | Raw SQL read models; no domain objects |

**Context map (all in one DB, one process family):**

- Ingestion → Routing: query "subscriptions matching (source, event type)".
- Ingestion → Delivery: `scheduleDeliveries(tx, eventId, endpointIds)` creates `pending` rows with `next_attempt_at = now()` in the same transaction. This is the only write path into the Delivery tables from outside.
- Routing → Delivery: `cancelPendingForEndpoint(tx, endpointId)` on archive or disable.
- Delivery → Routing: the worker reads endpoint URL, secrets and `is_active` through a read port.
- Inspection reads everything; it never writes.
- Contexts talk through exported application functions, never through each other's tables, except Inspection's read SQL.

### 1.3 The Delivery aggregate

One aggregate: **Delivery** (root), with Attempts as an append-only child collection. Invariants:

1. `attempt_count <= attempt_limit`; the claim refuses and fails the delivery when the limit is reached (fixes the review's crash-loop and replay bugs).
2. `processing` implies `locked_until` is set; `pending` implies `next_attempt_at` is set.
3. Only the holder of attempt N may record attempt N's result (`WHERE status='processing' AND attempt_count = N`).
4. Attempts are never updated or deleted, except by retention.
5. `webhook-id` = delivery id forever, including across replay.

**State machine (pure, in `delivery/domain/delivery.ts`):**

| From | Command | To | Guard / effect |
|---|---|---|---|
| pending | Claim | processing | due, `attempt_count < attempt_limit`; count+1; lease set |
| processing | Claim | processing | lease expired, same guard; count+1 |
| pending/processing | Claim | failed (`exhausted`) | `attempt_count >= attempt_limit` |
| processing | Record(Success) | succeeded | lease still ours |
| processing | Record(Retryable) | pending | count < limit; `next_attempt_at` from policy or clamped `Retry-After` |
| processing | Record(Retryable) | failed | count = limit |
| processing | Record(Permanent / Blocked) | failed | |
| processing | Record(EndpointGone) | failed | also deactivates the endpoint (cross-context command) |
| pending | CancelForEndpoint | cancelled | endpoint archived or disabled |
| processing | (after claim) endpoint inactive | cancelled | worker checks endpoint right after the claim |
| succeeded/failed/cancelled | Replay | pending | `attempt_limit = attempt_count + max`, `pending_trigger = 'replay'` |
| pending/processing | Replay | rejected | 409 |

The pure function returns a decision such as `{ next: 'pending', nextAttemptInMs }`. The repository applies it as a guarded `UPDATE … WHERE` and reports whether the guard matched. The same transition table drives both the pure tests and the SQL tests, so the two can't drift.

**Value objects (pure, immutable, tested directly):** `RetryPolicy` (base 30s, cap 1h, max attempts, jitter, `Retry-After` clamp), `Outcome` and `classify(response | error)`, `TargetUrl.parse` (static checks), `IpPolicy.isBlocked(ip)`, `SignedMessage` (Standard Webhooks sign/verify), `Secret` (`whsec_`), `Cursor`.

**Ports (TypeScript types in `app/ports.ts`; test doubles are plain objects):**

- `DeliveryRepo` (claim, record, replay, due-for-sweep, cancel).
- `Queue` (`enqueue(deliveryId, { delayMs, jobId? })`).
- `HttpSender` (`send(signedRequest) → Outcome + attempt data`). The adapter owns undici, the SSRF agent, the timeout, and the 4 KB capture.
- `Clock` and `Random` (pure calculations only).
- `UnitOfWork` (`withTx(fn)` hands the use case tx-bound repos).

### 1.4 Schema deltas vs v2 (from the review)

| Table | Change |
|---|---|
| deliveries | add `attempt_limit int NOT NULL`, `pending_trigger text CHECK IN ('initial','retry','replay')`; `CHECK (status <> 'pending' OR next_attempt_at IS NOT NULL)`; defaults `status='pending'`, `next_attempt_at=now()` |
| events | add `request_id text` (cross-process tracing without putting it in job data) |
| endpoints | add `previous_signing_secret_encrypted`, `previous_secret_expires_at` |
| sources | add `previous_verify_secret_encrypted`, `previous_secret_expires_at` |
| config | `RETRY_BASE_MS=30000`; backoff cap and max attempts unchanged |
| ingest logging | redact the ingest key from request URLs in Pino; treat unsigned sources' key as a capability URL; trust `external_event_id` only from signed sources |

## 2. Repository layout

```text
webhook-lab/
├── apps/
│   ├── api/        # composition root: builds repos, wires routes. No business rules.
│   ├── worker/     # composition root: BullMQ consumer, sweeper, dispatcher, undici SSRF adapter, metrics port
│   └── web/
├── packages/
│   ├── core/src/
│   │   ├── shared/      # ids, config schema, crypto (AES-GCM), ip-policy, standard-webhooks, clock/random ports
│   │   ├── delivery/    # domain/ (state machine, retry, classify)  app/ (use cases, ports)
│   │   ├── ingestion/   # domain/ (signature, event-type)           app/ (receive-event)
│   │   ├── routing/     # domain/ (target-url)                       app/
│   │   └── identity/
│   └── db/              # drizzle schema, migrations, repo implementations of core ports, UnitOfWork, read-model SQL
├── tests/e2e/           # compose-based acceptance tests + scriptable receiver
├── docs/ …              # as in v2, plus decisions/
└── .github/workflows/
```

**Dependency rules (enforced in CI by dependency-cruiser; also fails on cycles):**

- `core/**/domain` imports only `core/shared` and the standard library.
- `core/**/app` imports its own `domain`, `shared`, and other contexts' *app* exports.
- `core` never imports `db`, `fastify`, `bullmq`, `undici`, or `drizzle-orm`.
- `db` imports `core` types only. Apps import everything but contain no decisions.
- `apps/api` and `apps/worker` never import each other.

## 3. Runtime flows

**Ingest (API):**
verify body size and content type → find source (404 if archived) → verify signature over raw bytes (Routing/Ingestion domain) → `withTx { INSERT event ON CONFLICT DO NOTHING RETURNING; none returned → select existing, respond 200 duplicate; else match subscriptions → scheduleDeliveries (+ outbox rows in Phase 6) }` → after commit, try `Queue.enqueue` per delivery; on failure log and still return `202` (the sweeper recovers) → `202`.

**Deliver (worker):**
job `{ deliveryId }` → `claim` (guarded UPDATE, enforces the limit) → load event and endpoint; inactive endpoint → cancel → sign (new `webhook-timestamp`, `webhook-id` = delivery id) → `HttpSender.send` (host IP check before connect, plus `connect.lookup` check, manual redirects, 15 s timeout) → `classify` → `withTx { INSERT attempt; guarded UPDATE delivery }` (guard mismatch means someone took over: log and stop) → if `pending`, enqueue delayed job (outbox in Phase 6).

**Sweep:** every 30 s, select due or expired deliveries and enqueue them with unique job IDs. The claim decides, so duplicates are harmless.

## 4. TDD plan

### 4.1 Pyramid and tooling

| Level | Scope | Tools | Target speed |
|---|---|---|---|
| Unit / property | `core/**/domain`, `shared` | Vitest, fast-check | whole suite < 5 s, no Docker |
| Use case | `core/**/app` with fake ports | Vitest | < 10 s |
| Repository / SQL | `db` against real Postgres | Vitest + Testcontainers | per file < 5 s after container start |
| Route | API with real DB, fake Queue | `fastify.inject` | |
| Worker integration | real Postgres + Redis + scriptable local receiver | Vitest | |
| Acceptance / E2E | compose stack, black box over HTTP | Vitest + `tests/e2e` | few, slow, merge-gating |

### 4.2 Conventions

- **Double loop.** Write the failing acceptance test for the slice, then loop red → green → refactor on inner tests until it passes. Walking skeleton first (§6).
- **Test list before code.** Each slice starts with a written list of behaviours (and failure cases) in the PR description or a `*.test.ts` full of `it.todo`.
- **One Postgres container per run** (`globalSetup`); a **template database migrated once**, then `CREATE DATABASE … TEMPLATE` per test file. This gives isolation and real commits, which the concurrency tests need. No transaction-rollback-per-test.
- **Redis:** one container, a distinct key prefix and `FLUSHDB` per file.
- **No sleeping, no fake timers for DB time.** Tests set `next_attempt_at` or `locked_until` into the past with SQL to make a delivery due or expired. Pure code takes `now` and `random` as arguments.
- **Receiver fixture:** a local HTTP server with a scripted response sequence (`[503, 503, 200]`, delay, hang, redirect) and a request log for asserting headers and raw bytes.
- **Oracle tests for signing:** Standard Webhooks spec test vector, and cross-check against the reference `standardwebhooks` library as a devDependency if it is available (verify when adding).
- **Property tests (fast-check):** backoff stays in `[0.8·exp, exp]` and never exceeds the cap; `IpPolicy` blocks every address in every blocked range including IPv4-mapped IPv6; sign→verify round-trips and rejects any single-byte mutation; the state machine never leaves the legal transition table under random command sequences.
- **Coverage:** v8 coverage with a hard floor (90% lines and branches) on `core/**/domain` only. No global threshold. Optional Stryker mutation run on `core/delivery/domain`, nightly and non-blocking.
- **Naming:** `describe('<unit>') › it('<behaviour in plain words>')`; one behaviour per test.

### 4.3 First failing tests (from the review, written before the code they cover)

| # | Test | Level |
|---|---|---|
| 1 | Backoff over 8 attempts spans roughly 30 s to 1 h; the cap is reachable | unit |
| 2 | Replay of an exhausted delivery grants a fresh budget and exactly one more attempt after it | SQL |
| 3 | A delivery whose worker keeps dying reaches `failed` at the limit; no unbounded takeover | SQL + worker |
| 4 | `http://127.0.0.1/`, `[::ffff:7f00:1]`, and a hostname resolving to loopback are all blocked at send time | unit + worker |
| 5 | Custom `lookup` works with `all: true` (happy-eyeballs) and without | worker |
| 6 | Concurrent duplicate ingest → one event, one `202`, the rest `200 duplicate`, no aborted transaction | SQL + route |
| 7 | 10 parallel claims → exactly one wins; expired lease takeover bumps the count | SQL |
| 8 | Failure after event insert, before delivery insert → zero rows | SQL |
| 9 | Redis down during ingest → `202`, and the sweeper delivers after Redis returns | worker |
| 10 | Sweeper re-queues a delivery whose earlier job still exists in BullMQ's failed set | worker |
| 11 | `\u0000` JSON body stored with `payload = NULL`, raw bytes intact | route |
| 12 | Endpoint disabled between claim and send → delivery `cancelled`, no HTTP request | worker |
| 13 | Ingest key never appears in logs; secrets and signature headers never stored in `events.headers` | route |
| 14 | Unsigned source: attacker-chosen `webhook-id` doesn't create a dedupe hit | route |
| 15 | Production config with `ALLOW_PRIVATE_DESTINATIONS=true` refuses to start | unit + image smoke |

### 4.4 Failure-mode matrix (Phase 5–6 acceptance)

Crash points to simulate: after claim before send; after send before record; after record before enqueue; after enqueue before outbox mark; Redis down; Postgres restart. For each: assert the final delivery state, the attempt count, and that the receiver saw at least one request with a stable `webhook-id`. "At least once" is the assertion; never "exactly once".

## 5. CI/CD

### 5.1 Pull-request pipeline (GitHub Actions; all required status checks on `main`)

All jobs run in parallel after a cached `pnpm install --frozen-lockfile`. Node version comes from `.nvmrc`. Workflow `permissions: contents: read` by default; third-party actions are pinned by commit SHA.

| Job | What it runs | Blocks merge |
|---|---|---|
| `static` | `tsc -b`, ESLint, Prettier check | yes |
| `architecture` | dependency-cruiser rules and cycle check | yes |
| `unit` | Vitest for `core` and `shared` with coverage floor | yes |
| `integration-db` | Testcontainers: migrations, constraints, claim and sweep SQL, repos | yes |
| `integration-worker` | Postgres + Redis + receiver: retry, SSRF, crash and duplicate scenarios | yes |
| `api` | `inject` route tests; OpenAPI snapshot diff (committed `openapi.json` must match generated) | yes |
| `migrations` | (a) migrate from empty; (b) `drizzle-kit generate` produces no diff; (c) apply previous-`main` schema then migrate to head; (d) lint SQL with squawk (advisory at first) | yes (a–c) |
| `security` | `pnpm audit --prod` (fail on high), gitleaks, dependency-review, CodeQL | yes |
| `images` | build api and worker images (multi-stage, non-root), Trivy scan (fail on high/critical with a fix), start the prod image with a bad config and expect refusal (test 15) | yes |
| `e2e` | `docker compose up` the built images; run `tests/e2e` (signed event → delivery → 503 → retry → 200; SSRF block) | yes (path-filtered if slow) |
| `web` | typecheck, component tests, build (from Phase 8; Playwright smoke later) | yes, when present |

Local gate: `pnpm check` runs static + architecture + unit; an optional `lefthook` pre-push runs it. CI is the real gate. PR template carries the DoD checklist (§7).

Not in the PR gate: mutation testing (nightly), the 1M-row performance run (manual or nightly workflow that stores `EXPLAIN` output as an artifact).

### 5.2 Main branch and delivery

On merge to `main`:

1. Rebuild images, tag with the git SHA, and push to GHCR.
2. Deploy to the demo environment automatically. A GitHub Environment holds its secrets (use OIDC to the cloud provider if one is used; no long-lived cloud keys).
3. **Order:** run migrations as a one-off job (never on app boot, so N instances don't race) → deploy worker → deploy api → deploy web.
4. **Post-deploy smoke test:** send a signed test event to a seeded demo source whose endpoint is a public receiver we run; assert the delivery succeeds; fail the pipeline otherwise.
5. **Rollback:** redeploy the previous image SHA. Migrations are forward-only and follow expand/contract (additive first, remove only after no running version needs it), because API and worker versions overlap during rollout. No down-migrations.

Dependabot (or Renovate) for npm, Docker, and Actions, with the full PR pipeline as its gate. Releases: a `v0.x` tag per finished phase is enough; no changelog tooling.

### 5.3 Quality gates in one view

| Gate | Fails when |
|---|---|
| Types, lint, format | any error |
| Architecture | forbidden import or cycle |
| Domain coverage | below 90% lines or branches in `core/**/domain` |
| Migrations | schema drift, empty-DB failure, upgrade failure |
| OpenAPI | generated spec differs from committed snapshot |
| Security | high-severity advisory in prod deps, leaked secret, image CVE with fix |
| Prod-config safety | prod image starts with `ALLOW_PRIVATE_DESTINATIONS=true` |
| E2E | any acceptance scenario fails |

## 6. Build order (revised Phase 0)

The v2 phases stay; add a walking skeleton and write ADRs first.

**Step A — docs before code (about half a day):** ADRs 1–10 from v2, plus these three: *DDD-lite and where the layers stop*, *attempt_limit and the replay budget*, *test strategy (real DB, fakes only for ports)*. Commit the glossary from §1.1.

**Step B — Phase 0 foundation:** workspace, strict TS, ESLint/Prettier, dependency-cruiser config with the rules in §2, Vitest workspace, Testcontainers helper with the template-DB setup, compose file, config schema, and the CI workflow with all jobs from §5.1 stubbed to green. **CI exists before features.**

**Step C — walking skeleton (acceptance test red first):** one source, one endpoint, one subscription seeded by SQL; `POST /ingest` stores the event and creates one delivery; the worker claims it, sends it unsigned to the local receiver, records one attempt, marks `succeeded`. Naive in places (no retries, no SSRF agent, plain `setTimeout` enqueue is not allowed; use BullMQ from day one). The e2e test passes in CI. Thickening now happens in vertical slices.

**Step D — thicken, in this order:** schema and constraints (Phase 1) → management API (2) → ingress hardening (3) → worker hardening: signing, SSRF agent, leases (4) → retries, sweeper, replay, concurrency (5) → outbox (6) → performance (7) → dashboard (8) → operations and polish (9). Each slice starts from its failing tests (§4.3 for the review items).

## 7. Definition of done (per slice)

- Test list written first; all red tests now green; no `it.todo` left for in-scope behaviour.
- `pnpm check` and the PR pipeline green.
- Migrations reviewed as SQL; expand/contract respected.
- OpenAPI snapshot updated if routes changed; errors use the shared error shape.
- No secret, ingest key, or full payload in logs (tests 13).
- One short note in `docs/learning-log.md`; ADR added if a decision changed.

## 8. Open decisions

1. **Deploy target** for the demo (managed container platform vs a VPS with compose). It affects §5.2 but nothing before Phase 9. Default: decide at Phase 8.
2. **Node version:** pin the current LTS in `.nvmrc` at Phase 0 and verify the exact version then.
3. **Mutation testing:** keep Stryker as a nightly extra, or drop it. Default: skip until Phase 5.
4. **squawk migration linting:** advisory at first, blocking once the schema stabilises after Phase 2.

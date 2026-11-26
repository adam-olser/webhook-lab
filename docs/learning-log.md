# Learning log

One short note per phase: what was built, what surprised us.

## A: ADRs and glossary

Thirteen ADRs and the glossary. The v2 plan with ADRs 1 to 10 was not in the repository, so those ten were written from the v3 decisions table. Worth reading them against the original if it turns up.

## 0: foundation

- `typescript-eslint` does not support TypeScript 7 (peer range stops below 6.1), so `typescript` is pinned to 6.x until it does.
- `skipLibCheck` had to be `true`: drizzle-orm's bundled typings do not compile without it.
- Testcontainers with Rancher Desktop: the active docker context was a stopped colima, and Ryuk tried to mount the socket path from `DOCKER_HOST`. `TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock` fixes the second.

## 1: schema

Every constraint has a rejecting test. Constraint names in Postgres errors are the cheapest way to assert which rule fired (`/deliveries_attempts_within_limit/`).

## C: walking skeleton

BullMQ 6 treats `ioredis` as an optional peer. Without it the worker emitted an `error` event in a tight loop and vitest died with an out-of-memory crash that pointed nowhere near the cause. Bisecting (consumer on or off, then a standalone script against a Redis container) found it in minutes. Always attach an `error` listener to a BullMQ `Worker`.

## 2: management API

Routes are declared once with Zod schemas; the same declaration validates input, types the handler and generates the OpenAPI document that is snapshot-tested. Rows are parsed in the db layer, so the response schema documents rather than re-validates.

## 3: ingress

`INSERT ... ON CONFLICT DO NOTHING RETURNING id` instead of catching the unique violation: an error aborts the transaction. Ten concurrent duplicates give one `202` and nine `200 duplicate`. Only signed sources may set `external_event_id`; otherwise anyone who knows a capability URL could poison deduplication.

## 4: worker hardening

Node's `dns.lookup` callback has two shapes (`all: true` returns an array), and undici's happy-eyeballs path uses the array form, so the SSRF `lookup` must handle both. IP-literal hosts skip `lookup` entirely, hence the extra host check before connecting. A hostname that resolves to loopback is blocked too (tested with `localhost`).

## 5: retries, sweeper, crash points

The claim is the only guard, so duplicate jobs, a crashed worker and a stale lease all reduce to "someone calls claim again". The crash-point tests assert at least once with a stable `webhook-id`, never exactly once.

## 6: outbox

`FOR UPDATE SKIP LOCKED` belongs in the dispatcher (the transaction spans the enqueue) and not in the sweeper (the lock is released at commit). The direct enqueue stays as a fast path and marks the row published, so the outbox only does work when something failed.

## 7: query plans

On 1M rows the sweeper query went from about 35 ms to 0.02 ms with two partial indexes, and the list queries from 30 to 100 ms to well under 1 ms. The first migration used `DESC NULLS LAST`, which does not match the default `ORDER BY ... DESC`, so the planner ignored three indexes; only the plan comparison showed it. Details in [perf/phase-7.md](perf/phase-7.md).

## 9: operations (partial)

The compose smoke test caught a deployment mistake that no unit test could: `extra_hosts: host-gateway` pointed `host.docker.internal` at the Docker VM instead of the machine running the receiver. The worker did the right thing meanwhile (three connect errors, three attempt rows, backoff). A production image started with `ALLOW_PRIVATE_DESTINATIONS=true` exits with status 1 (test 15).

## 8: dashboard and local run

A small React and TanStack Query app (events, deliveries, attempts, replay, sources, endpoints). Vite proxies `/api` to the API, so there is no CORS and no API URL setting; every response is parsed with Zod. Running it for real found three things the tests could not: `tsx` needs the `watch` subcommand before `--env-file`, api and worker both bound `METRICS_PORT` (the worker now has `WORKER_METRICS_PORT`), and a root script named `setup` collides with the built-in `pnpm setup`, which edits your shell profile (renamed `bootstrap`).

Rate limiting: `@fastify/rate-limit` per ingest key and per API key. The routes must be registered inside `app.after()`, otherwise the plugin has not loaded yet and the per-route limits are silently ignored; the 429 test caught it.

## Not done

- Phase 9: a deploy target, the GitHub Environment and the post-deploy smoke test, images pushed to GHCR, Dependabot.
- `drizzle-kit`-independent SQL lint (squawk), Stryker, and a knip run.
- The CI workflow has never run on GitHub; the same commands pass locally.

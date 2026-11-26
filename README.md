# Webhook Lab

A backend learning project: receive webhooks through a **source**, store them, fan out to **endpoints** through **subscriptions**, deliver with background workers, record every **attempt**, replay on demand. Plan: [docs/plan-v3.md](docs/plan-v3.md). Rules: [docs/rules.md](docs/rules.md). Decisions: [docs/decisions/](docs/decisions/README.md).

## Run it locally

Node 24 (`.nvmrc`), pnpm 10 and Docker.

```bash
pnpm install
pnpm bootstrap     # creates .env from .env.example, starts postgres + redis, runs migrations
pnpm seed          # demo user, source, endpoint and subscription; prints an API key and an ingest URL
pnpm dev           # api :3000, worker, dashboard :5173, and a demo receiver :4000
```

Open http://localhost:5173, paste the API key, then send the `curl` command that `pnpm seed` printed. The event shows up under Events, with its delivery and attempts; the receiver prints the signed request it got. Stop the receiver or run `pnpm receiver 4000 503` to watch retries and backoff, and use Replay on a finished delivery.

Ports: api 3000, dashboard 5173, receiver 4000, api metrics 9100, worker metrics 9101.

## Commands

```bash
pnpm check          # typecheck, lint, format, architecture, unit tests (no Docker)
pnpm test:int       # integration tests: Testcontainers starts Postgres 18 and Redis 8
pnpm test:all

docker compose --profile app up --build -d       # the whole stack in containers
pnpm exec tsx tests/e2e/smoke.ts                 # black-box smoke test against it
pnpm --filter @webhook-lab/db perf               # 1M-row query plans (docs/perf/phase-7.md)
pnpm --filter @webhook-lab/api create-key you@example.com   # another API key
```

If Testcontainers cannot find Docker (for example Rancher Desktop with another docker context active):
`DOCKER_HOST=unix://$HOME/.rd/docker.sock TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock pnpm test:int`.

## Using it

```bash
KEY=whk_...                                       # from create-key
curl -s -XPOST localhost:3000/api/v1/sources   -H "authorization: Bearer $KEY" -H 'content-type: application/json' -d '{"name":"demo","signed":true}'
curl -s -XPOST localhost:3000/api/v1/endpoints -H "authorization: Bearer $KEY" -H 'content-type: application/json' -d '{"name":"me","targetUrl":"https://example.com/hook"}'
curl -s -XPUT  localhost:3000/api/v1/sources/$SOURCE/subscriptions/$ENDPOINT -H "authorization: Bearer $KEY" -H 'content-type: application/json' -d '{}'
curl -s -XPOST localhost:3000/api/v1/ingest/$INGEST_KEY -H 'content-type: application/json' -d '{"type":"demo.created"}'   # unsigned sources
```

Secrets (`verifySecret`, `signingSecret`) are returned once. The OpenAPI document is at `/api/v1/openapi.json`; the committed snapshot is [apps/api/openapi.json](apps/api/openapi.json). Metrics are on `METRICS_PORT` (api and worker), not on the public port.

## Status

Phases A to 8 are done, plus the operational half of 9. Not built: a deploy target, the post-deploy smoke test and pushing images to GHCR. See [docs/learning-log.md](docs/learning-log.md).

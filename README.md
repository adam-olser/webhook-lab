# Webhook Lab

A backend learning project: receive webhooks through a **source**, store them, fan out to **endpoints** through **subscriptions**, deliver with background workers, record every **attempt**, replay on demand. Plan: [docs/plan-v3.md](docs/plan-v3.md). Rules: [docs/rules.md](docs/rules.md). Decisions: [docs/decisions/](docs/decisions/README.md).

## Commands

Node 24 (`.nvmrc`) and pnpm 10.

```bash
pnpm install
pnpm check          # typecheck, lint, format, architecture, unit tests (no Docker)
pnpm test:int       # integration tests: Testcontainers starts Postgres 18 and Redis 8
pnpm test:all

pnpm dev:infra                                   # postgres + redis via compose
cp .env.example .env                             # then set ENCRYPTION_KEY (openssl rand -base64 32)
pnpm --filter @webhook-lab/db migrate            # one-off job, never on app boot
pnpm --filter @webhook-lab/api create-key you@example.com   # prints an API key once
pnpm dev:api & pnpm dev:worker

docker compose --profile app up --build -d       # the whole stack in containers
pnpm exec tsx tests/e2e/smoke.ts                 # black-box smoke test against it
pnpm --filter @webhook-lab/db perf               # 1M-row query plans (docs/perf/phase-7.md)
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

Phases A, 0, C, 1 to 7 and the operational half of 9 are done. Not built: the dashboard (phase 8) and the deploy target and post-deploy smoke (phase 9). See [docs/learning-log.md](docs/learning-log.md).

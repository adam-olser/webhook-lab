# Webhook Lab

A backend learning project: receive webhooks through a **source**, store them, fan out to **endpoints** through **subscriptions**, deliver with background workers, record every **attempt**, replay on demand. Plan: [docs/plan-v3.md](docs/plan-v3.md). Rules: [docs/rules.md](docs/rules.md). Decisions: [docs/decisions/](docs/decisions/README.md).

## Try it with Docker

No Node, no clone of the toolchain, no domain. You need Docker.

```bash
git clone https://github.com/adam-olser/webhook-lab && cd webhook-lab/deploy
./quickstart.sh     # starts it on http://localhost:3000 and prints an API key
```

Open <http://localhost:3000/events>, paste the key and press **Set up a demo for me**. It pulls the published images (amd64; Apple Silicon runs them emulated). It is for trying it out; a real server uses [docs/deploy.md](docs/deploy.md).

## Run it locally

Node 24 (`.nvmrc`), pnpm 10 and Docker.

```bash
pnpm install
pnpm bootstrap     # creates .env from .env.example, starts postgres + redis, runs migrations
pnpm seed          # demo user, source, endpoint and subscription; prints an API key and an ingest URL
pnpm dev           # api :3000, worker, dashboard :5173, and a demo receiver :4000
```

Open http://localhost:5173, paste the API key, then send the `curl` command that `pnpm seed` printed. The event shows up under Events, with its delivery and attempts; the receiver prints the signed request it got. Stop the receiver or run `pnpm receiver 4000 503` to watch retries and backoff, and use Replay on a finished delivery.

### Emulate traffic

With `pnpm dev` running:

```bash
pnpm traffic                          # ~2 events/s for 60 s
pnpm traffic --rate 10 --seconds 120  # heavier
```

It creates demo sources and endpoints through the API and sends mixed event types (`order.created`, `payment.failed`, `user.deleted`, ...). The receiver gives each endpoint a different personality: `reliable` always 200, `flaky` 35% 503 (retries, then succeeds), `broken` always 500 (keeps retrying with backoff), `rejecting` 400 (fails at once), `slow` 2.5 s. A signed source also resends some requests, which come back `200 duplicate`. Retries use `RETRY_BASE_MS=5000` locally so you see them within seconds; open the Deliveries tab and filter by status.

Ports: api 3000, dashboard 5173, receiver 4000, api metrics 9100, worker metrics 9101.

## Commands

```bash
pnpm check          # typecheck, lint, format, architecture, unit tests (no Docker)
pnpm test:int       # integration tests: Testcontainers starts Postgres 18 and Redis 8
pnpm test:all

docker compose --profile app up --build -d       # the whole stack in containers
pnpm exec tsx tests/e2e/smoke.ts                 # black-box smoke test against it
pnpm --filter @webhook-lab/db perf               # 1M-row query plans (docs/perf/phase-7.md)
pnpm --filter @webhook-lab/api create-key you@example.com   # another API key for an existing user (--new-user creates one)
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

## How it fits into your system

Webhook Lab is a **receiver and relay**, not a proxy. It does not see HTTP traffic by itself: it only captures requests that something sends to a source's ingest URL.

```
 Stripe / GitHub / your backend          Webhook Lab                       your services
 ------------------------------          -----------                       -------------
 POST /api/v1/ingest/<ingestKey>  --->   verify signature (if signed)
                                         store event + one delivery        POST https://your-service/hook
                                         per subscribed endpoint   --->    (signed, retried with backoff)
                                         answer 202
```

1. **Create a source.** Each source gets its own ingest URL (`/api/v1/ingest/<ingestKey>`). Put that URL in the third party's webhook settings, or call it from your own code. Only requests to that URL are captured.
2. **Create endpoints and subscribe them.** An endpoint is where you want events delivered. Subscribing connects a source to an endpoint; one event fans out to every subscribed endpoint.
3. **Events are stored first, delivered second.** Ingest answers `202` once the event is committed. Delivery happens afterwards and is retried (exponential backoff, a bounded number of attempts, replayable from the API or the dashboard).
4. **Delivery is at-least-once.** Your receiver can see the same event twice. Dedupe on the `webhook-id` header, which is stable across retries.

### Sending events in (producers)

Any HTTP client works:

```bash
curl -XPOST $BASE/api/v1/ingest/$INGEST_KEY -H 'content-type: application/json' -d '{"type":"order.created","id":"o_1"}'
```

For a `signed` source, sign the raw body with the source's `verifySecret` and send the Standard Webhooks headers `webhook-id`, `webhook-timestamp`, `webhook-signature`. A repeated `webhook-id` is acknowledged with `200 {"duplicate": true}` and not stored again, so producers can retry safely.

### Receiving deliveries (consumers)

Every delivery is signed with the endpoint's `signingSecret` (`whsec_...`) following the [Standard Webhooks](https://www.standardwebhooks.com) spec. Verify against the **raw** request body before parsing it, using any Standard Webhooks library:

```ts
import { Webhook } from 'standardwebhooks';

const wh = new Webhook(process.env.SIGNING_SECRET); // whsec_...
const event = wh.verify(rawBody, {
  'webhook-id': req.headers['webhook-id'],
  'webhook-timestamp': req.headers['webhook-timestamp'],
  'webhook-signature': req.headers['webhook-signature'],
}); // throws on a bad signature or a timestamp older than 5 minutes
```

Respond `2xx` quickly to acknowledge. `5xx`, `408`, `429`, redirects, timeouts and connection errors are retried (a `Retry-After` header is honoured); `410` disables the endpoint; other `4xx` are permanent failures. Redirects are never followed. During secret rotation both the old and new secret are valid, so verify with either.

There is no client package yet: the HTTP API is the integration surface, and the OpenAPI document ([apps/api/openapi.json](apps/api/openapi.json)) can be used to generate a typed client in any language.

## Public read-only API (showcase)

To show a source's activity publicly without handing out credentials, list its id in `PUBLIC_SOURCE_IDS` (comma-separated, empty by default = off). The API then serves three unauthenticated `GET` routes, rate limited per client address and cacheable for 5 s:

| Route                                              | Returns                                                                                        |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `/api/v1/public/overview`                          | source names, totals, delivery counts by status, p50/p95 latency of successful attempts (24 h) |
| `/api/v1/public/timeseries?window=1h\|6h\|24h\|7d` | events and successful/failed attempts per time bucket, gaps filled with zeros                  |
| `/api/v1/public/events?limit=20`                   | recent events: type, time, and per delivery the endpoint **name**, status and attempt count    |

The dashboard app uses these for its public page: visitors without an API key land on a showcase (KPIs, a traffic chart with 1h/6h/24h/7d windows, and a recent-events feed). The admin dashboard is at `#/admin` (anyone who already has a key in the tab goes there directly), and the two link to each other.

What is never returned: payloads, headers, ingest keys, signing secrets, target URLs, error text, or anything from a source that is not listed. The queries are scoped to the explicit id list (not to a user) and live in `packages/db/src/sql/public.ts`; an integration test seeds secrets and a private source and fails if any of them appears in a response. Endpoint names, source names and event types are public, so do not put anything sensitive in them. Event types come from the sender, so they are cut to 64 characters.

## Deploying

Free single-VM setup (Google Cloud e2-micro or Oracle Always Free, Caddy, compose, GHCR images, encrypted off-site backups): [docs/deploy.md](docs/deploy.md). Pushes to `main` build and publish images (arm64 by default, `DEPLOY_PLATFORMS` to change); the deploy job is off until the server exists (`DEPLOY_ENABLED=true`).

## Status

Phases A to 8 are done, plus the operational half of 9 and the hardening items in [docs/learning-log.md](docs/learning-log.md). The deploy pipeline (images to GHCR, SSH deploy with a smoke test and rollback, backups) has run for real on a Google Cloud e2-micro (first deploy, smoke test and a signed delivery to an outside receiver verified); backups are set up from [docs/deploy.md](docs/deploy.md) and have not run against R2 yet.

## License

[MIT](LICENSE).

# Self-hosting

Webhook Lab runs as four small services: the API (which also serves the dashboard and these docs), a worker that sends deliveries, PostgreSQL 18 and Redis 8. PostgreSQL holds all state; Redis only moves delivery ids to the worker.

## Quick try with Docker

You only need Docker. This starts everything on your machine from the published images, with secrets made for you, and prints an API key:

```bash
git clone https://github.com/adam-olser/webhook-lab && cd webhook-lab/deploy
./quickstart.sh
```

Open `http://localhost:3000/events`, paste the key, and press **Set up a demo for me**: it creates a source, an endpoint that points at the built-in demo receiver, and sends the first event. The local instance has no per-account limits and may deliver to your own machine (`http://host.docker.internal:PORT`). Stop it with `docker compose --env-file .env.quickstart -f compose.quickstart.yml down`; add `-v` to delete its data. For a server others will use, see below.

## Locally (for development)

You need Node 24, pnpm 10 and Docker.

```bash
pnpm install
pnpm bootstrap     # creates .env, starts postgres and redis, runs migrations
pnpm seed          # a demo user, source, endpoint and subscription; prints an API key and an ingest URL
pnpm dev           # api :3000, worker, dashboard :5173 and a demo receiver :4000
```

Open the dashboard, paste the API key, and send the `curl` command that `pnpm seed` printed. The event appears under Events with its delivery and attempts. Run `pnpm receiver 4000 503` to make the demo receiver fail and watch the retries.

## On one server

The production stack is one Docker Compose file: Caddy (which gets and renews the HTTPS certificate by itself), the API, the worker, PostgreSQL and Redis. It is built to fit a single small virtual machine. Images are built by CI and the server pulls a tagged version.

The settings you must provide:

| Setting | What it is |
| --- | --- |
| `DOMAIN` | The public host name. Its DNS must point at the server before the first start. |
| `POSTGRES_PASSWORD` | A long random password for the database. |
| `API_KEY_HASH_SECRET` | At least 32 random characters. API keys are stored as keyed hashes made with it. |
| `ENCRYPTION_KEY` | Exactly 32 random bytes, base64. It encrypts every stored signing secret. Losing it makes those secrets unreadable, so back it up. |

Optional settings:

| Setting | What it does |
| --- | --- |
| `PUBLIC_SOURCE_IDS` | Comma-separated source ids whose aggregate numbers the public page shows. Empty turns the public view off. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `PUBLIC_URL` | Sign in to the dashboard with GitHub. All three or none. |
| `ALLOW_KEY_LOGIN` | Set to `false`, once GitHub sign-in works, to hide the paste-a-key option. |
| `LIMIT_SOURCES`, `LIMIT_ENDPOINTS`, `LIMIT_API_KEYS`, `LIMIT_EVENTS_PER_DAY` | What one account may hold and send: 5, 5, 5 and 1000 events in any 24 hours by default. Over the limit, creating one more answers `403 LIMIT_REACHED` (the `details` name the limit), and an event answers `429 DAILY_LIMIT_REACHED` with `Retry-After`. Accounts that existed before the limits arrived, and any you set `unlimited = true` on in the `users` table, have no limits. |
| `LIMIT_RETENTION_DAYS` | How long an account with limits keeps its events: 7 days by default. The account without limits keeps them for `RETENTION_DAYS` (30). Events with a delivery still in flight are never removed. |
| `SIGNUP` | `closed` (default): only a GitHub account you linked can sign in. `open`: any GitHub account that passes the checks makes its own account, with the limits above. |
| `SIGNUP_MIN_ACCOUNT_AGE_DAYS`, `SIGNUP_MAX_ACCOUNTS`, `SIGNUP_PER_ADDRESS_PER_HOUR` | The checks for `open`: the GitHub account must be at least this old (30 days), there can be at most this many accounts (200), and one address can make this many new ones an hour (5; kept in memory). |
| `DELIVERY_MAX_ATTEMPTS`, `RETRY_BASE_MS`, `RETRY_AFTER_MAX_MS`, `DELIVERY_TIMEOUT_MS` | The retry policy and the time a delivery may take. |
| `RETENTION_DAYS` | How long events are kept. Older ones are removed by the retention job. |

## Users and keys

A user exists only because an operator made one. A key script creates API keys for an existing user, and creates a user only when asked to explicitly, so a mistyped address cannot create an empty account. GitHub sign-in is linked to an existing user by its numeric GitHub id; signing in never creates a user.

## Keeping it healthy

The API and the worker each expose Prometheus metrics on a port that is not public. Postgres should be backed up; losing the database loses the stored events and secrets. Test your restore.

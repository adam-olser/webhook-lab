# What is next

Status: proposed, 2026-12-12. Sizes: **S** under half a day, **M** one to two days, **L** more than three. Priority comes from two questions: can it lose or hide a customer's events, and does it block the next person from using the service?

## 1. Where we are

Built and live: ingest, signed delivery with retries and replay, the dashboard, GitHub sign-in, per-account limits with retention and account deletion, open sign-up (on, `SIGNUP=open`), the CLI login, the client package (not yet on npm) and the Docker quickstart. The two web plans and the onboarding plan are done except npm publishing.

What went wrong this week, and why it sets the order: a hand-run `docker compose up` started a stale `:latest` image and silently downgraded the live API. Deploys now write the tag into `.env` (#72). The Caddy retry (#64, #67) covers the api restart gap. Neither has been seen working on the server yet.

## 2. Plan

### P0: finish what is already shipped (this week)

| # | Item | Size | Done when |
|---|---|---|---|
| 1 | Check the deploy changes on the server: `.env` has `TAG=<sha>`, and the Caddy 502/503 log shows no hit inside a deploy window | S | Both confirmed after one real deploy. Needs the owner to read the VM. |
| 2 | One real sign-up by someone else's GitHub account (30 days or older) | S | The address after sign-in has no `login=` and the account exists. Needs a second person. |

### P1: do not lose or hide events (next)

| # | Item | Size | Why / notes |
|---|---|---|---|
| 3 | Uptime check on `/api/v1/health/ready` from outside, with a message to the owner | S | Free service, no code. We learned about the downgrade from a user, not an alarm. |
| 4 | Find out why the server was slow (4 s health check) | S-M | One e2-micro holds Postgres, Redis, api, worker and Caddy. Look at `docker stats` and swap first; the fix may be memory limits or a smaller worker. |
| 5 | The sender (qr-studio) retries on 5xx | S | Outside this repo. Caddy holds a request for 20 s; anything longer still returns 502. |
| 6 | A smoke check that sends a signed event through the public URL after every deploy and waits for the delivery | M | Today the smoke test checks pages; a missing route like `/hooks/demo` went unnoticed. |

### P2: help the next user

| # | Item | Size | Notes |
|---|---|---|---|
| 7 | Usage meter: events today, sources, endpoints and keys against their limits | M | One read-only account endpoint plus a panel on the dashboard. Limits are already counted in `limits.ts`. |
| 8 | Point a new account at the CLI and the client package | S | A checklist step with the exact command. Better after npm. |
| 9 | Publish `@webhook-lab/client` to npm | S | Blocked on the owner's npm account. Fallback name `webhook-lab-client`. Trusted publishing, no stored token. |
| 10 | Alert when an endpoint is auto-disabled or keeps failing | M | Decide the channel first: a banner in the dashboard (no new infrastructure) or email (needs a sender). Start with the banner. |

### P3: later, only with demand

| # | Item | Size | Notes |
|---|---|---|---|
| 11 | Multi-arch images (amd64 and arm64) | M | Repo is public, so Actions minutes are free. QEMU builds are slow; use native runners. |
| 12 | Terms, privacy and an abuse process | M | Required before any paid plan: we store payloads and send HTTP for strangers. |
| 13 | Monitoring and a second server, or managed Postgres | L | Not on $0 hosting. |
| 14 | Billing: plan column, Stripe Checkout, limits per plan | L | Limits are already config; only start after 13 and real interest. |

## 3. Order and why

1 and 2 need no design and close open questions. 3 then 4 come before more users, since open sign-up is already on and the server is one small VM. 6 is the guard against the failure that already happened. 7 and 10 are what a stranger notices first: they hit a limit or stop receiving and want to know why. Everything in P3 waits for someone to ask.

## 4. Decisions needed

- Alert channel for item 10: dashboard banner first, or email?
- Is `SIGNUP=open` staying on while items 3 and 4 are open? The account cap (200) and per-address limit bound the risk, but the server has no failover.

## 5. Plan for P1 and P2

Each item is its own pull request, built test first, in this order. Items that need the owner or another repo ship the part that can live here and say what is left.

| Item | What is built in this repo | What is left for the owner |
|---|---|---|
| 3 Uptime alert | `.github/workflows/uptime.yml`: a scheduled check of `/api/v1/health/ready` that retries before it fails, so one blip is not an alarm. A failed run is emailed by GitHub. Free on a public repo, no outside account. Needs the `PUBLIC_URL` variable that already exists. | Watch that the first scheduled run is green. GitHub can delay schedules by several minutes, so this finds an outage within about ten minutes, not seconds. |
| 4 Slow server | `deploy/diagnose.sh`: prints memory, swap, load, disk, container memory and restart counts and OOM kills, with no secrets. | Run it on the VM while the server is slow and send the output. The fix (limits, swap, a smaller worker) follows the evidence. |
| 5 Sender retries | A section in the ingest docs: retry on 5xx and network errors with backoff, keep the same event id so a retry cannot double-deliver. | A few lines in qr-studio; the snippet is in the pull request. |
| 6 Delivery smoke test | `smoke.sh` posts to the demo receiver without a signature and expects `401`, so a missing route fails the deploy. If `SMOKE_INGEST_KEY` is set, it also sends a signed event through the public URL and waits for the delivery to succeed. | Add a source and a subscribed endpoint to the demo receiver for a smoke account, and put its ingest key in the `production` environment as `SMOKE_INGEST_KEY`. Optional; the unsigned check works without it. |
| 7 Usage meter | `GET /account/usage` (sources, endpoints, API keys, events in the last 24 hours, each with its cap; the operator account has none) and a panel on the Access page with a bar per limit. | Nothing. |
| 8 CLI and package pointer | A third onboarding step with the exact `npx` command and a link to the package page. Hidden until the package is published, so it never points at a name that does not exist. | Publishing (item 9). |
| 9 Publish to npm | `.github/workflows/publish-client.yml`: publishes on a `client-v*` tag with trusted publishing and provenance, no stored token. `pnpm pack` is checked in CI so a bad package fails before a release. | Create the npm account, claim the name, add the repo as a trusted publisher. |
| 10 Failing-endpoint banner | `GET /account/attention`: endpoints the service disabled (a `410 Gone`), and active endpoints with three or more failed deliveries in 24 hours and no success. A banner at the top of the dashboard names them and links to the Endpoints page. | Decide on email later; none is built. |

**Done for the whole group when:** every pull request has its tests, `pnpm check` and the integration project pass, and the docs say what the owner still has to do.

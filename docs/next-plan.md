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

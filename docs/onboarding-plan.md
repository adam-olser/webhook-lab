# Onboarding plan

Status: in progress. Built: Q1, L1 (with retention and account deletion), S1 (open sign-up, closed by default), P1 (command-line login) and P2 (the package). H1 (the Docker quickstart) is built too. Publishing to npm needs your npm account. The decisions are in section 7.

## 1. Who we are onboarding

| Person | Wants | Today |
|---|---|---|
| A visitor | See what it does in a minute | The public page and the docs. Works. |
| A developer | Try it with their own endpoint | **Cannot.** Only the owner can sign in. |
| A self-hoster | Run their own copy | Clone, Node 24, pnpm, Docker, four commands. No prebuilt path. |

## 2. What stops them

1. **No way in, by choice.** GitHub OAuth itself works for any account. The server then looks the GitHub id up among linked identities (`findIdentity`) and refuses an unknown one with "not allowed". Identities exist only when the owner links one with `deploy/link-github.sh`, because ADR 15 chose a single user: sign-up needs limits, and none exist yet. It is a policy, not a technical limit, and this plan replaces it.
2. **Four steps before the first result.** A new account must create a source, create an endpoint, subscribe it, then send an event. The checklist helps, but each step is still a form.
3. **Self-hosting is the dev workflow.** There is no `docker compose up` from published images, and the images are private.
4. **The key is a terminal story.** `pnpm seed` prints an API key; the sign-in page says "Need a key?" and points at a script.


## 3. Direction

Anyone signs in with GitHub and gets an account and an API key. A small package uses that key, so the flow is: sign up, copy one command, send an event.

**Why open sign-up needs work first.** Today the service would send HTTP requests to any URL for any stranger, from a free VM with a 1 GB disk. Delivery is already SSRF-safe (it cannot reach private addresses), so the risks are volume and storage, not access to our network. Limits per account (section 5) close that.

**A guest sandbox is no longer needed as the main path.** A signed-in account with a one-click demo setup reaches the first result as fast. It stays an optional later step for visitors who will not sign in.

## 4. The package

One npm package, `@webhook-lab/client`, used by the sender of events and by the receiver of deliveries:

- `sendEvent(type, payload)`: posts to the source's ingest URL with the key. Retries and idempotency keys are built in.
- `verifySignature(headers, body, secret)`: the Standard Webhooks check from [docs](/docs/receiving-deliveries), so nobody copies a snippet.
- A CLI, `npx @webhook-lab/client login`: shows a code, the person approves it on the Access page, and the account's API key is stored in the user's config. It is the device flow (RFC 8628), chosen over a loopback redirect because it works over SSH and in containers.

Open questions are in section 7.

## 5. Steps

| Step | What | Size |
|---|---|---|
| Q1 | **One-click demo setup** in the checklist: a source, an endpoint pointing at the demo receiver, the subscription, the first event. Four steps become one button. | Small |
| S1 | **Open sign-up.** An unknown GitHub identity creates a user instead of being refused, if the GitHub account is at least 30 days old. A switch (`SIGNUP=open`, default closed) keeps the old behaviour; ADR 15 gets an amendment. | Small |
| L1 | **Per-account limits**, enforced in SQL and by the rate limiter, with a clear error code each: sources, endpoints, events per day, event body size, stored days (older events are deleted), and deliveries in flight. A user can delete their own account and all data. | Medium |
| P1 | **The CLI login** (`/api/v1/cli/*`: a code the person approves in the dashboard, exchanged once for a new API key named after the device). | Medium |
| P2 | **The package**: `sendEvent`, `verifySignature`, the CLI, published to npm, with a docs page. | Medium |
| H1 | **Self-host quickstart**: public images, `deploy/compose.quickstart.yml`, a README section. | Small |

Order: Q1, L1, S1 (sign-up opens only after the limits exist), P1, P2, H1. Invites and the guest sandbox are dropped unless sign-up proves too risky.

### Starting limits per account (to tune)

| Limit | Value |
|---|---|
| Sources / endpoints | 5 / 5 |
| Events per day | 1,000 |
| Retention | 7 days |
| Event body | the ingest limit |
| API keys | 5 |
| New accounts per address | 5 per hour |
| Total accounts | 200 (a switch, so the disk cannot be filled) |

## 6. Tests

- **S1:** an unknown identity creates exactly one user and one identity, even on two parallel callbacks; an account younger than the minimum is refused with its own message; with the switch closed it is refused as before.
- **L1:** each limit refuses the next item with its own code; limits are per account, so one account cannot starve another; retention deletes only old rows; account deletion removes every row of that user.
- **P1:** the key is handed over once, an unknown secret looks like an expired one, approval needs a sign-in and respects the key cap.
- **P2:** `verifySignature` against the published Standard Webhooks vectors; `sendEvent` retries on 5xx and not on 4xx.
- **Q1, H1:** as before: the demo setup is idempotent; CI starts the quickstart file and runs the smoke test.

## 7. Decisions

1. **Open sign-up: yes**, with the limits above and a check that the GitHub account is real (below).
2. **The package: the full one** (client, verifier, CLI).
3. **npm name:** nothing is published under `webhook-lab` or `@webhook-lab/client` (the registry returns 404 for both). Whether the `@webhook-lab` scope itself is free cannot be checked without an npm account. When P2 starts: create an npm account, then try to create the free organisation `webhook-lab`. If it is taken, publish unscoped as `webhook-lab-client`. Publishing from CI uses npm trusted publishing (OIDC), so no token is stored.
4. **Images are already public.** An anonymous pull of both returns 200, so H1 needs no change there (the line in `docs/deploy.md` that says they are private is stale).

### Is the user real

A GitHub sign-in alone proves little. S1 refuses an account that is younger than 30 days (`SIGNUP_MIN_ACCOUNT_AGE_DAYS`, read from the user's `created_at` that GitHub already returns), and the limits above apply per address and in total. This raises the cost of a throwaway account without asking for an email or a phone. It does not stop a patient attacker, which is why the per-account limits (L1) are the real defence.

## 8. Not doing

- Teams, roles and billing.
- Email sign-in or a password. GitHub and keys are enough.
- Product analytics. Counting accounts in the database is enough.

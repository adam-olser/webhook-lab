# Onboarding plan

Status: proposed. Nothing here is built; the decisions in section 5 come first.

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
- A CLI, `npx @webhook-lab/client login`: opens the browser, signs in with GitHub, and stores the account's API key in the user's config, so `sendEvent` needs no setup. The key comes back through a local loopback address (the same flow GitHub's own CLI uses), never through a pasted string.

Open questions are in section 7.

## 5. Steps

| Step | What | Size |
|---|---|---|
| Q1 | **One-click demo setup** in the checklist: a source, an endpoint pointing at the demo receiver, the subscription, the first event. Four steps become one button. | Small |
| S1 | **Open sign-up.** An unknown GitHub identity creates a user instead of being refused. A switch (`SIGNUP=open`, default closed) keeps the old behaviour; ADR 15 gets an amendment. | Small |
| L1 | **Per-account limits**, enforced in SQL and by the rate limiter, with a clear error code each: sources, endpoints, events per day, event body size, stored days (older events are deleted), and deliveries in flight. A user can delete their own account and all data. | Medium |
| P1 | **The CLI login** (`/api/v1/auth/cli/*`: a loopback redirect carrying a one-time code, exchanged for a new API key named after the device). | Medium |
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

- **S1:** an unknown identity creates exactly one user and one identity, even on two parallel callbacks; with the switch closed it is refused as before.
- **L1:** each limit refuses the next item with its own code; limits are per account, so one account cannot starve another; retention deletes only old rows; account deletion removes every row of that user.
- **P1:** the code works once, expires, and cannot be exchanged by another device; the redirect only goes to a loopback address.
- **P2:** `verifySignature` against the published Standard Webhooks vectors; `sendEvent` retries on 5xx and not on 4xx.
- **Q1, H1:** as before: the demo setup is idempotent; CI starts the quickstart file and runs the smoke test.

## 7. Decisions needed

1. Open sign-up on this server (with the limits above), or keep it closed and let people run their own copy?
2. The package: client plus verifier plus CLI as above, or only the CLI that signs in and prints a key?
3. npm scope: publish as `@webhook-lab/client` (needs the npm org) or under your own name.
4. Images public for H1 (they hold no secrets).

## 8. Not doing

- Teams, roles and billing.
- Email sign-in or a password. GitHub and keys are enough.
- Product analytics. Counting accounts in the database is enough.

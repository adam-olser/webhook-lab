# Onboarding plan

Status: proposed. Nothing here is built; the decisions in section 5 come first.

## 1. Who we are onboarding

| Person | Wants | Today |
|---|---|---|
| A visitor | See what it does in a minute | The public page and the docs. Works. |
| A developer | Try it with their own endpoint | **Cannot.** Only the owner can sign in. |
| A self-hoster | Run their own copy | Clone, Node 24, pnpm, Docker, four commands. No prebuilt path. |

## 2. What stops them

1. **No way in.** The GitHub login only lets in an identity that the owner linked with `deploy/link-github.sh`; any other account gets "not allowed" (ADR 15 chose a single user on purpose). A developer who follows the docs reaches a sign-in page they cannot pass.
2. **Four steps before the first result.** A new account must create a source, create an endpoint, subscribe it, then send an event. The checklist helps, but each step is still a form.
3. **Self-hosting is the dev workflow.** There is no `docker compose up` from published images, and the images are private.
4. **The key is a terminal story.** `pnpm seed` prints an API key; the sign-in page says "Need a key?" and points at a script.

## 3. Options for the developer who wants to try it

| Option | What it is | Cost | Risk |
|---|---|---|---|
| Invite | The owner adds a GitHub username; that person's first sign-in creates their account. | Small | None beyond the people invited. |
| Open sign-up | Anyone signs in with GitHub. Needs per-user quotas, retention, account deletion. | Large | The service would send HTTP requests to any URL for strangers, from a free VM with a 1 GB disk. |
| Guest sandbox | A **Try it** button creates a short-lived guest account, no sign-in. Its only endpoint is the built-in demo receiver, so nothing leaves the server. | Medium | A public write path: bounded by rate limits, a cap on live guests, and expiry. |

**Recommendation:** the guest sandbox is the main answer (zero friction, no relay risk), invites cover friends and reviewers, and open sign-up stays out. A visitor gets value in seconds without an account, which is the point.

## 4. Steps

| Step | What | Size |
|---|---|---|
| Q1 | **One-click demo setup** in the checklist: creates a source, an endpoint pointing at the demo receiver, and the subscription, then sends the first event. Four steps become one button. | Small |
| G1 | **Guest sandbox.** `POST /api/v1/guests` makes a guest user with a session cookie, one source and the demo endpoint, then redirects to the dashboard. Guests expire after an hour, a cleanup job deletes them and their data, and the dashboard shows a banner with the time left. Needs an ADR (the showcase's "no public write path" does not cover this). | Medium |
| I1 | **Invites.** The Access page lists allowed GitHub usernames and lets the owner add or remove one. A first sign-in by an invited login creates the user and links the identity; anyone else is still refused. | Small |
| H1 | **Self-host quickstart.** Public images, `deploy/compose.quickstart.yml`, a README section and a docs page: `docker compose up`, one command that prints a first API key, open the dashboard. | Small |

Order: Q1 (helps every signed-in user), G1, H1, I1. G1 depends on Q1's demo setup.

### G1 limits (starting values, to tune)

| Limit | Value |
|---|---|
| Guest lifetime | 60 minutes, hard stop |
| Live guests at once | 50 |
| New guests per address | 5 per hour |
| Events per guest | 200 |
| Sources and endpoints per guest | 1 and 1, the demo receiver only |
| Body size | the normal ingest limit |

## 5. Decisions needed

1. Is a public write path acceptable for the sandbox (rate limited, expiring, demo receiver only)? Without it, a developer can only look.
2. Do we want invites (I1) at all, or is the sandbox enough?
3. Should the images become public for H1? They contain no secrets.

## 6. Tests

- **Q1:** the demo setup is idempotent (running it twice makes one source), and the first event reaches the demo receiver. Unit for the web steps; Testcontainers for the endpoint.
- **G1:** limits hold (51st guest, 6th from one address, 201st event are refused); expiry deletes the guest and all its rows; a guest cannot read or reach another account; a guest cannot create an endpoint with another URL.
- **I1:** an uninvited account is refused as before; removing an invite stops the next sign-in and keeps existing data.
- **H1:** CI starts the quickstart compose file and runs the smoke test against it.

## 7. Not doing

- Open sign-up, teams and roles (ADR 15's later decision).
- Email sign-in or a password. GitHub and keys are enough.
- Product analytics. If we want to know the sandbox is used, count guests in the database.

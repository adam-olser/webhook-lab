# 15. Dashboard login with GitHub and session cookies

Status: accepted (amended 2026-12-05: the dashboard moved from `/#/admin` to real paths, `/events` first, and failed sign-ins land on `/events?login=denied` or `/events?login=failed`; amended 2026-12-06: `SIGNUP=open` lets an unknown GitHub account make a limited account if it is at least 30 days old, there is room and its address has not made too many; closed stays the default and keeps the single-user behaviour below)

## Context

Today the only credential is the API key (`whk_<prefix>_<secret>`). It protects the management API, and the dashboard is just a client of that API:

- The sign-in screen asks for the key and keeps it in `sessionStorage` (`apps/web/src/api.ts`). It dies with the tab, so every new tab or browser needs the key pasted again.
- A key is shown once and stored as a keyed hash (ADR 6). Lose it and the only way back is SSH to the server and the `create-key` script. That script upserts the user by email, so a mistyped email silently creates a second, empty user.
- Any script running in the page can read the key. The key can create and revoke other keys (`/api-keys`), so it is a powerful credential. There is no Content Security Policy yet.
- The dashboard cannot create, list or revoke keys even though the API can.

The deployment is a single operator on a single $0 VM (ADR 14). There is no email provider and there should not be one. The public showcase, the public read-only routes, the ingest URLs and the health checks are deliberately unauthenticated and are not affected by this decision.

### Who needs what

| Actor                                            | Needs                                  | Credential today                    | After this ADR                                  |
| ------------------------------------------------ | -------------------------------------- | ----------------------------------- | ----------------------------------------------- |
| Anyone on the internet (recruiter, crawler, bot) | Read the showcase and public stats     | none                                | none (unchanged)                                |
| A sender (qr-studio, Stripe)                     | POST events to one source              | the source's ingest URL             | the ingest URL (unchanged)                      |
| A script or integration                          | Call the management API                | API key                             | API key (unchanged)                             |
| The operator in a browser                        | Use the dashboard                      | API key pasted into the page        | **GitHub login, then a session cookie**         |
| The operator, GitHub unavailable                 | Get in anyway                          | API key                             | API key through a break-glass flag (see below)  |

## Goals

1. The operator signs in once per device and stays signed in for days, with no secret to paste or remember.
2. Losing a credential is recoverable without SSH for the common case, and recoverable with SSH for the worst case.
3. No credential that can administer the system is readable by page scripts.
4. Nothing changes for senders, scripts and anonymous visitors.
5. $0: no new paid service, no email delivery, no new process to run.
6. The change ships dark: with the new configuration absent, behaviour is byte-for-byte today's.

## Non-goals

- Multiple users, roles or teams. The data model already scopes every row by `user_id`, so this can be added later; it is not needed now.
- A guest or demo view of the dashboard for visitors. Considered and deferred (see Out of scope).
- Replacing API keys. They remain the credential for machines.

## Options considered

| Option                                    | Good                                                                                             | Bad                                                                                                                                     | Verdict                                         |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| **Sign in with GitHub (OAuth app)**       | No password to store, reset or brute-force. GitHub's 2FA protects the account. Free.            | A callback flow to write and test. Depends on GitHub being up to sign in. One manual setup step (create the OAuth app).                 | **Chosen**                                      |
| Username and password                     | No third party.                                                                                  | Hashing parameters to get right, brute-force and lockout logic, a reset path that needs the server anyway, and a password to lose.      | Rejected: most code for the weakest result      |
| Passkeys (WebAuthn)                       | Best security and UX.                                                                            | A library, a registration ceremony, a bootstrap problem (the first credential), device loss handling. More than one operator needs.     | Deferred: a good later upgrade, not a first step |
| Email magic link                          | No password.                                                                                     | Needs a mail provider, SPF/DKIM/DMARC on a domain we do not own (DuckDNS), and deliverability. Breaks the $0 and no-extra-service rule. | Rejected                                        |
| Generic OIDC (Google, Auth0, Keycloak)    | Standard.                                                                                        | Same flow as GitHub with more configuration, or a service to host. GitHub already holds the operator's identity and 2FA.                | Rejected: no advantage over GitHub              |
| Cloudflare Access or Tailscale in front   | Zero app code.                                                                                   | Needs a domain on Cloudflare (we use DuckDNS) or a tailnet client on every device. Does not help the "paste a key" problem for API use. | Rejected for this deployment                    |
| HTTP basic auth at Caddy                  | Ten lines of config.                                                                             | Collides with `Authorization: Bearer` used by the API, no logout, the credential rides every request, no session lifetime.             | Rejected (acceptable only as a stopgap)         |
| Exchange the pasted key for a cookie      | Smallest change, removes the key from page scripts after login.                                  | Does not fix losing the key or signing in on a new device.                                                                              | Rejected: solves one of the three problems      |
| Keep `sessionStorage`, switch to `localStorage` | One line.                                                                                  | Persistent and script-readable. Worse for a credential that can mint more credentials.                                                   | Rejected                                        |

## Decision

Add a browser login with **GitHub OAuth (authorization-code flow)** that ends in a **server-side session carried by an httpOnly cookie**. The management API accepts either a Bearer API key or the session cookie and resolves both to the same `userId`, so no management route changes.

In one sentence each:

1. **Who may sign in** is decided by rows in a `user_identities` table that bind an immutable GitHub numeric id to an existing `user_id`. A row is created deliberately, by someone with server access, never by a login. A login never creates a user.
2. **What the browser holds** is an opaque random session token in a `__Host-` cookie. Page scripts cannot read it. The server stores only its hash.
3. **What GitHub is used for** is proving who you are once. The GitHub access token is used for one `GET /user` call and discarded; it is never stored.
4. **What is not changed**: ingest, the public routes, API-key authentication, the worker, and delivery.

## Detailed design

### Identity and authorization

- Authentication produces a `userId`, exactly as `createAuthenticator` does today. Authorization stays "a user sees only rows with their `user_id`" and is untouched.
- The identity key is GitHub's **numeric account id**, not the login name. Logins can be renamed and later claimed by someone else; the numeric id cannot. It is stored as an opaque `subject` string.
- New configuration (all optional; absent means the feature is off):
  - `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`: the OAuth app. The secret is a `Secret` type (rules T3), never logged.
  - `PUBLIC_URL`: the site origin, used to build the callback URL and to check `Origin`.
  - `ALLOW_KEY_LOGIN` (default `true`): whether the dashboard still offers "paste an API key". Set to `false` in production once GitHub login works.
- All of the above are read in `core/shared/config` only (rules 17) and validated together: `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` are all-or-none, and `PUBLIC_URL` is required when they are set. There is deliberately **no** admin email or admin GitHub id in configuration: who may sign in lives in the database, next to the user it belongs to.

### Login flow

```
Browser                         API                                GitHub
  | GET /api/v1/auth/github/login |                                  |
  |------------------------------>| make state and a PKCE verifier; set __Host-oauth (httpOnly, 10 min)
  |<---- 302 to github.com/login/oauth/authorize?client_id&redirect_uri&state&code_challenge&code_challenge_method=S256
  |--------------------------------------------------------------->  user signs in, approves
  |<---- 302 back to /api/v1/auth/github/callback?code&state
  | GET callback (with state cookie)|                                |
  |------------------------------>| check state == cookie, single use
  |                               | POST github.com/login/oauth/access_token (code, code_verifier)  --->
  |                               | GET  api.github.com/user (token)                 --->
  |                               | look up identity (github, id) -> user_id; none? 403, log result only
  |                               | (a login never creates a user or a link)
  |                               | create session, set __Host-session cookie
  |<---- 302 to /events
```

- `state` is 32 random bytes, bound to the short-lived httpOnly `__Host-oauth` cookie, compared in constant time and deleted on use. This defends against login CSRF (an attacker making your browser sign in as them).
- **PKCE (S256) is used.** GitHub added PKCE for OAuth apps on github.com in July 2025 and recommends it; it accepts `S256` only and does not require it. The server generates a random `code_verifier`, sends its SHA-256 as `code_challenge`, and sends the verifier when exchanging the code, so a stolen authorization code is useless on its own. `state` stays regardless: it defends the login against CSRF, PKCE defends the code.
- A new session is created on every login (no session fixation). Any previous session cookie is replaced.
- The redirect target after login is fixed (`/events`), never taken from a query parameter, so there is no open redirect.
- Failure of any step answers a generic error page and logs only the result and reason code (`state_mismatch`, `not_allowed`, `github_error`), never the code, state, token, login name or id.

### Identities

An identity is the answer to "which user is this GitHub account?", kept in the database as a first-class, auditable row instead of an environment variable.

| Column       | Type        | Notes                                                                                  |
| ------------ | ----------- | -------------------------------------------------------------------------------------- |
| `id`         | uuid (v7)   | primary key                                                                            |
| `user_id`    | uuid        | references `users`; the user whose data the login opens                                |
| `provider`   | text        | `'github'`, enforced with a CHECK (text plus CHECK, as in ADR 10)                      |
| `subject`    | text        | the provider's immutable id (GitHub's numeric id)                                      |
| `label`      | text null   | the login name at link time, for humans only. It is never used to authorise anything.  |
| `created_at` | timestamptz |                                                                                        |

`UNIQUE (provider, subject)` means one GitHub account maps to at most one user.

**Why bound to `user_id` and not to a configured email**

- **One source of truth.** A configured email can disagree with the database, and an email can be mistyped. The link names the user by id.
- **No account creation at login.** With "find or create by email", a typo silently makes a second, empty user, which is the same trap `create-key` has today. Here a login can only open a user that already exists.
- **Immutable on both sides.** A user id and a GitHub numeric id do not change; an email and a login name do.
- **Auditable and reversible.** Unlinking is deleting a row. Backups and restores carry the links with them.
- **Ready for more than one identity** (a second GitHub account, later a passkey) without a schema change, even though the first rollout links one.

**Linking is an explicit operator action**, done once on the server with `link-github.sh <email-or-user-id> <github-id>`. It resolves the email to a user id **at link time**, fails if no such user exists, never creates one, and refuses an identity that is already linked elsewhere. The numeric id comes from GitHub's public API (`https://api.github.com/users/<login>`, field `id`). A later enhancement could let a signed-in operator link another account from the dashboard; it is not part of this decision because it needs the OAuth state bound to the signed-in user.

### Sessions

New table `sessions`:

| Column         | Type        | Notes                                                                  |
| -------------- | ----------- | ---------------------------------------------------------------------- |
| `id`           | uuid (v7)   | primary key                                                            |
| `user_id`      | uuid        | references `users`                                                     |
| `token_hash`   | text unique | SHA-256 of the token. The token has 256 bits of entropy, so a fast hash is correct here (it is not a password). |
| `created_at`   | timestamptz |                                                                        |
| `last_seen_at` | timestamptz | updated at most once a minute, not on every request                    |
| `expires_at`   | timestamptz | absolute limit, 30 days                                                |
| `revoked_at`   | timestamptz | set on logout                                                          |
| `device_label` | text null | A coarse label such as "Safari on macOS", derived from the `User-Agent` at login and capped at 60 characters. The raw `User-Agent` and the IP address are never stored. |

- **Lifetime:** valid while `now < expires_at` (30 days absolute) and `now - last_seen_at < 7 days` (idle). Both numbers are constants, easy to change.
- **Lookup:** by `token_hash` with a unique index; one indexed query per authenticated request.
- **Cleanup:** the worker's retention job (`apps/worker/src/retention.ts`) also deletes sessions past `expires_at`, or revoked for more than a day.
- A new table `user_identities` (below). `users` itself does not change. The migration is additive (expand only), generated by drizzle-kit and reviewed (rules 10).
- Every state change that matters (create, revoke) is a single guarded statement, as elsewhere in this codebase. There is no read-then-write.

### Cookies

| Cookie             | Value                | Attributes                                                              |
| ------------------ | -------------------- | ----------------------------------------------------------------------- |
| `__Host-session`   | opaque session token | `HttpOnly; Secure; SameSite=Lax; Path=/`, no `Domain`, `Max-Age` 30 days |
| `__Host-oauth`     | `state.verifier` (both base64url, so `.` cannot occur inside either) | `HttpOnly; Secure; SameSite=Lax; Path=/`, `Max-Age` 600, deleted on use |

- The `__Host-` prefix makes browsers refuse the cookie unless it is `Secure`, has `Path=/` and no `Domain`, so a sibling subdomain (DuckDNS gives us a shared parent domain) cannot set or shadow it.
- `SameSite=Lax` is required because the OAuth redirect back from GitHub is a cross-site top-level navigation that must carry the state cookie. The session cookie uses the same setting; see CSRF below for why that is sufficient here.
- Cookies are parsed and serialised by `@fastify/cookie`, the maintained Fastify plugin (same family as `@fastify/static` and `@fastify/rate-limit`). It is audited and checked with `pnpm audit` when added. What stays in `core` as pure, property-tested code is the policy: the attribute set (the `__Host-` rules) and the expiry decisions.

### Authenticator

`createAuthenticator` becomes: Bearer header first; otherwise the session cookie; otherwise `401 UNAUTHORIZED`. If both are present the Bearer key wins, so scripts that also carry a stale cookie behave as before.

A cookie-authenticated request that is not `GET`/`HEAD`/`OPTIONS` must pass the CSRF check below before it reaches the handler. Bearer requests are exempt: a browser never attaches an `Authorization` header on its own, so they are not forgeable cross-site.

### CSRF

The management API has no CORS plugin, so browsers will not let other sites read its responses, but that does not stop a cross-site form post from being **sent**. It matters here because management routes parse the body as JSON regardless of `Content-Type` (the `*` content-type parser hands the route a buffer). Defences, in depth:

1. `SameSite=Lax` stops browsers attaching the cookie to cross-site `POST`, `PUT`, `PATCH` and `DELETE`. No management route changes state on `GET`, and a test asserts it.
2. For cookie-authenticated unsafe methods the `Origin` header must equal `PUBLIC_URL`'s origin. A missing `Origin` is refused. (Same-origin `fetch` always sends it on unsafe methods.)
3. The dashboard also sends a fixed custom header (`x-requested-with: webhook-lab`) on unsafe requests, and the server requires it. A cross-site request cannot add a custom header without a CORS preflight, which the server never approves.

### Outbound calls to GitHub

Rule 16 says all outbound HTTP goes through the SSRF-safe sender in `apps/worker/src/http`, and `fetch` and `undici` are banned elsewhere. That rule exists to stop **user-controlled destinations** (ADR 5). The API now must call GitHub, and `api` cannot import from `worker` (layering: apps do not import each other).

Decision: a single small module, `apps/api/src/github.ts`, is the only API code allowed to make outbound requests, with these constraints enforced in code and by an ESLint override scoped to that one file:

- The host is one of two string constants (`github.com`, `api.github.com`). No part of the URL, header or body that selects the destination comes from a request.
- `redirect: 'error'`, a hard timeout (rules 20), a response size cap, and a strict Zod parse of every response (rules T1).
- It is a port (`GithubPort`) so tests substitute a fake; CI never contacts GitHub.

Rule 16 is amended in the same PR to name this exception and the reason.

### Dashboard (web)

- `GET /api/v1/auth/config` (public) returns `{ github: boolean, keyLogin: boolean }`.
- `GET /api/v1/auth/session` returns the signed-in user (email) or `401`. The dashboard uses it on load.
- The sign-in screen shows **Sign in with GitHub** (a plain link to the login route) when `github` is true, and the key field only when `keyLogin` is true.
- `POST /api/v1/auth/logout` revokes the session and clears the cookie. Sign out calls it.
- `fetch` calls rely on same-origin cookies and add the CSRF header on unsafe methods. The `Authorization` header is sent only if a key was pasted.
- Auth routes are rate limited per client address with a tighter budget than management (`/auth/*`, 20 a minute), under the existing `TRUST_PROXY` handling.
- **API keys page** (separate PR, same theme): list (name, prefix, created, last used), create (shown once, with Copy), and revoke. The API routes exist today. This removes the SSH step for rotating or replacing a key.

### Local development

GitHub login is optional. With no `GITHUB_*` configuration, `auth/config` says `github: false, keyLogin: true` and the dashboard behaves exactly as today (paste a key, `pnpm seed`). `Secure` cookies work on `http://localhost` in Chromium and Firefox but not Safari, which is another reason dev keeps the key flow. Developers who want to try the OAuth path register a **separate** OAuth app for `http://localhost:5173`. GitHub now allows several redirect URIs on one app, but a shared app would put the production client secret on a laptop, so keeping two apps is deliberate.

### Break-glass and recovery

| Situation                                  | Recovery                                                                                                          |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| GitHub is down, or you lost GitHub access  | SSH to the VM, set `ALLOW_KEY_LOGIN=true` (or create a key with the helper), restart the api. API keys still work for `curl` throughout. |
| You want a different GitHub account     | SSH to the VM, delete the old identity row and run `link-github.sh` with the new id. Existing sessions of the old identity stay valid until revoked, so revoke them too. |
| A session cookie leaks (stolen laptop)     | Sign out everywhere from the keys page, or `UPDATE sessions SET revoked_at = now()` on the server.                |
| The GitHub client secret leaks             | Regenerate it in GitHub, update `.env`, restart. Existing sessions are unaffected (they do not depend on it).     |
| Wrong person gets in                       | Not possible by design: sign-in needs a linked identity, and linking needs server access. Checked on every callback.            |

A one-command helper on the VM (`create-key.sh`) replaces the long compose line. It takes the user explicitly and **refuses to create a new user** unless `--new-user` is passed, removing the empty-user mistake. `link-github.sh <email-or-user-id> <github-id>` creates the identity link described above.

### Security headers

Sessions raise the cost of script injection: httpOnly stops cookie theft, but injected script could still act as the signed-in user. Payloads are untrusted data rendered in the dashboard, so as defence in depth the same effort adds, on the HTML and API responses:

- `Content-Security-Policy: default-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`. Self-hosted fonts (already shipped) are what make `font-src 'self'` possible. `'unsafe-inline'` is for style attributes only, not scripts.
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, and `Strict-Transport-Security` from Caddy.
- A standing invariant, already true: no `dangerouslySetInnerHTML`. The JSON viewer builds elements from text, never HTML.

### Observability

A counter `auth_logins_total{result}` (`ok`, `state_mismatch`, `not_allowed`, `github_error`) and a gauge of active sessions. Logs carry the result only. The Pino redact list (rules 19) gains `req.headers.cookie` and `res.headers["set-cookie"]`.

## Threat analysis

| Threat                                                  | Mitigation                                                                                              | Residual risk                                        |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| A stranger signs in                                     | Only an identity an operator has explicitly linked to a user can sign in, checked server-side on every callback.                        | GitHub account takeover; GitHub's 2FA is the control |
| Login CSRF (attacker signs you in as them)              | `state` bound to a short-lived httpOnly cookie, single use, constant-time compare.                       | none known                                           |
| Cross-site request forging a change                     | `SameSite=Lax`, `Origin` check, required custom header.                                                 | none known                                           |
| Session theft by page script (XSS)                      | httpOnly cookie, CSP, no raw HTML rendering.                                                            | injected script can still act as the user while it runs |
| Session theft over the network                          | `Secure` cookie, TLS and HSTS from Caddy.                                                               | none known                                           |
| Stolen device                                           | 7 day idle, 30 day absolute expiry, revoke from the keys page or SQL.                                   | the stolen window                                    |
| Sibling subdomain plants or shadows a cookie            | `__Host-` prefix.                                                                                       | none known                                           |
| Open redirect after login                               | Fixed redirect target, no user-supplied URL.                                                            | none                                                 |
| SSRF through the new outbound calls                     | Two constant hosts, no redirects, timeouts, size cap, validated responses, one file allowed to do it.   | a future edit adds a variable host (guarded by lint)  |
| Secret leakage in logs                                  | Cookies and `set-cookie` redacted; callback logs result only; client secret is a `Secret`.              | review                                               |
| Brute force or abuse of `/auth/*`                       | Per-address rate limit; nothing to guess (no password).                                                 | none known                                           |
| Token database leak                                     | Only SHA-256 hashes stored; tokens are 256-bit random.                                                  | none known                                           |
| GitHub outage locks the operator out of the UI          | Break-glass flag and API keys.                                                                          | needs SSH                                            |

## Rollout and rollback

1. Ship the schema (expand only) and the code with the new configuration **absent**. Behaviour is unchanged; this is verified by a test that runs the existing suites with no `GITHUB_*` variables.
2. Create the GitHub OAuth app (Settings, Developer settings, OAuth Apps). Register the single exact callback `https://<host>/api/v1/auth/github/callback`, **turn wildcard redirect matching off**, and do not request any scope (identity only) or `offline_access` (we discard the token and never refresh it). Then add `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `PUBLIC_URL` to the VM's `.env` and restart the api. Nobody can sign in yet: no identity is linked.
3. Link your GitHub account to your existing user on the VM: `./link-github.sh <your-email> <github-numeric-id>`. It fails loudly if that user does not exist.
4. Sign in with GitHub in a private window. Confirm sources and events are present (same user).
5. Only then set `ALLOW_KEY_LOGIN=false`. Keep a terminal open to the VM until a second sign-in from a fresh browser works.
5. Only then set `ALLOW_KEY_LOGIN=false`. Keep a terminal open to the VM until a second sign-in from a fresh browser works.

Rollback at any step is configuration only: unset the GitHub variables (or set `ALLOW_KEY_LOGIN=true`). The new tables are additive and harmless when unused. Dropping them is a later, separate contract migration (rules 10).

## Testing

Written first, per the project's TDD rule.

- **Unit and property (pure, in `core`):** the `__Host-` cookie attribute set; the PKCE verifier and challenge (against the RFC 7636 test vector); the device label for common browsers and operating systems, the "Unknown device" fallback, and the length cap; session token generation (randomness injected as a port, rules 2); hashing; the idle and absolute expiry decision with an injected clock; the `Origin` and CSRF header check; allowlist decision.
- **SQL (Testcontainers, never mocked):** create, look up, touch (at most once a minute), expire (idle and absolute), revoke, retention delete; the unique `(provider, subject)`; lookup of an identity to its user; linking refuses an unknown user and an identity already linked elsewhere.
- **Routes (real app, fake `GithubPort`):** login redirect carries `state` and sets the state cookie; callback success sets the session cookie with the right attributes; wrong, missing and replayed `state`; an id with no linked identity is refused with no session and no detail leaked, and no user or link row is ever created by a login; an error from GitHub; cookie auth works on the existing management routes; Bearer still works and wins when both are sent; cross-origin and missing-`Origin` unsafe requests are refused with a cookie; the same requests succeed with a Bearer key; logout revokes and clears; an expired or revoked session is `401`; `auth/config` reflects the configuration; the app with no `GITHUB_*` set behaves as today; logs and responses contain no token, code, state or cookie value.
- **Web (component):** the sign-in screen for each combination of `github` and `keyLogin`; the session probe on load; sign out calls logout; unsafe requests carry the CSRF header; a `401` mid-session returns to sign-in.
- **Lint:** an ESLint override allows outbound requests in `apps/api/src/github.ts` only, with a test that it fails elsewhere.

## Delivery plan

Each PR stays under the project's roughly 400 line target and ships dark.

1. **ADR** (this document) and, when accepted, the README index entry.
2. **Schema:** `sessions` and `user_identities`, their SQL functions and integration tests.
3. **Sessions in the authenticator:** core helpers (including the device label), cookie auth, CSRF guard, `auth/session`, `auth/logout`, `auth/config`, redact list. Testable without GitHub.
4. **GitHub login:** `GithubPort`, the two routes, configuration, metrics, the rule 16 amendment and lint override.
5. **Dashboard:** sign-in screen, session probe, sign out, CSRF header, and the API keys page.
6. **Security headers:** CSP and friends in Caddy and the API's static responses; a test that the HTML carries them.
7. **Operations:** `create-key.sh` (no new user by default), `link-github.sh`, the runbook (OAuth app steps, recovery table), and the rollout steps above.

Separate from this ADR, and not dependent on it: static, crawler-readable HTML and Open Graph tags for the public showcase.

## Consequences

- The operator signs in once per device and stays in for days. A lost key no longer strands them.
- No credential that can administer the system is readable by page scripts. The only script-readable secret left is a pasted API key, and only while `ALLOW_KEY_LOGIN` is on.
- One more table, one more config group, and one small outbound client to maintain. The attack surface grows by the auth routes, which are small and fully tested.
- Signing in depends on GitHub being reachable. The break-glass path needs SSH. For a single-operator showcase this is acceptable and is documented.
- Every authenticated request now does one indexed session lookup instead of one key lookup, with one write at most a minute (today the key path writes `last_used_at` on every request; that could use the same throttle later).
- The amended rule 16 is a narrow, linted exception, not a general permission for the API to make outbound calls.

## Risks

- **GitHub OAuth app misconfiguration** (callback URL mismatch) is the most likely setup failure. The runbook gives the exact value and the rollout checks it before the key login is turned off.
- **`SameSite=Lax` plus `__Host-` assumes HTTPS in production.** Caddy provides it; local development uses the key flow.
- **Session cookie on a shared parent domain** (DuckDNS) is why the `__Host-` prefix is not optional.
- **Scope creep toward multi-user.** The model already allows several linked identities and users, but the runbook links exactly one. Adding other people also needs roles, an invitation story and per-user limits, which is a separate decision.

## Questions resolved in review

1. **PKCE:** yes, with `S256`. Verified against GitHub's changelog entry of 14 July 2025 ("PKCE support for OAuth and GitHub App authentication"): supported on github.com for OAuth apps, `S256` only, recommended and not required. GitHub Enterprise Server documentation says it is not supported there, which does not apply to this deployment.
2. **Cookies:** use `@fastify/cookie`.
3. **Session lifetimes:** 7 days idle and 30 days absolute, as proposed.
4. **What to record per session:** a coarse device label only (for example "Safari on macOS"), derived on the server from the `User-Agent` at login by a small pure function in `core` with a fallback of "Unknown device". No IP address and no raw `User-Agent`. The list exists so the operator can tell their own devices from an unknown one and revoke it; a label does that, while an IP is the most personal field and the least reliable. Revisit if more than one person ever signs in.

Also confirmed while researching, and reflected above: new OAuth apps default to expiring user tokens (8 hours, refresh 6 months), which is irrelevant because the token is used once and dropped; apps can register up to ten redirect URIs and GitHub made wildcard matching a visible, per-URI setting that should be disabled. A changelog entry about deprecating redirect-URI fragments could not be read in full; this design does not put a fragment in `redirect_uri` (the `/#/admin` fragment is our own redirect after login, not GitHub's), so it should not apply.

## Open questions

1. Whether a signed-in operator should be able to link another GitHub account from the dashboard (needs the OAuth state bound to that session). Default: not in this decision; the CLI covers it.

## Out of scope

- **A read-only guest view of the dashboard** for visitors such as recruiters. It needs a viewer role, redaction of ingest URLs and secrets, synthetic data and abuse limits. Revisit if someone asks; screenshots in the README are the cheap alternative.
- **Passkeys.** A natural later step; it would sit beside GitHub login, not replace the session model.
- **Multi-user and roles.**
- **Changing API-key semantics** (scopes, expiry). Worth a separate ADR.

## References

- ADR 6 (secrets), ADR 7 (capability URLs), ADR 5 (SSRF defence), ADR 14 (single VM).
- `apps/api/src/auth.ts`, `apps/web/src/api.ts`, `packages/core/src/shared/config.ts`, `docs/rules.md` rules 2, 10, 16, 17, 19, 20, T1, T3.
- GitHub documentation: "Authorizing OAuth apps" and "Best practices for creating an OAuth app".
- GitHub changelog: "PKCE support for OAuth and GitHub App authentication" (14 July 2025) and "Multiple redirect URIs and token refresh for OAuth apps" (14 August 2026).
- RFC 7636 (PKCE), RFC 6265bis (cookies and the `__Host-` prefix).

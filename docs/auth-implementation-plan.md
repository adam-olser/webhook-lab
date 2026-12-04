# Dashboard login: implementation plan

Implements [ADR 15](decisions/0015-dashboard-login-with-github-and-session-cookies.md). The ADR says **what and why**; this document says **how, in what order, and how we know it works**. Where they disagree, the ADR wins and this file is corrected.

## 0. Progress

| #   | PR                                                | Branch                          | Scope      | Status         |
| --- | ------------------------------------------------- | ------------------------------- | ---------- | -------------- |
| 1   | This plan                                         | `docs/auth-implementation-plan` | `docs`     | #26 open       |
| 2   | Schema and SQL: sessions, identities              | `feat/identity-schema`          | `db`       | #27 open       |
| 3   | Core: session tokens, PKCE, policy, device label  | `feat/identity-core`            | `core`     | #28 open       |
| 4   | API: cookie sessions, CSRF, `auth/*`, `sessions`  | `feat/identity-sessions-api`    | `api`      | #29 open       |
| 5   | API: GitHub login (client, routes, metrics, lint) | `feat/identity-github`          | `api`      | #30 open       |
| 6   | Web: sign-in, session probe, sessions and keys    | `feat/web-sign-in`              | `web`      | #31 open       |
| 7   | Security headers (CSP and friends)                | `feat/api-security-headers`     | `api`      | #32 open       |
| 8   | Operations: link and key scripts, runbook         | `feat/identity-operations`      | `ci`       | #33 open       |
| 9   | Crawler-readable showcase (independent)           | `feat/web-static-showcase`      | `web`      | #34 open       |

PRs 2 to 8 are a **stack**: each is based on the previous branch, so each diff shows only its own step. Merge them in order; after each squash merge the next is rebased onto `main`. PR 9 is based on `main` and can merge at any time.

Each PR ships **dark**: with the new configuration absent the application behaves exactly as today. Each PR is rebased on `main`, squash-merged, and stays near the 400 changed line target (generated migrations and the lockfile excepted).

## 1. What we are building

A browser login for the operator with **GitHub OAuth (authorization code with PKCE)** that ends in a **server-side session carried by an httpOnly cookie**. The management API accepts either a Bearer API key or the session cookie and resolves both to a `userId`, so no management route changes. Who may sign in is a row in `user_identities`, created on the server by an operator, never by a login.

Unchanged: ingest, the public showcase routes, health checks, API-key authentication, the worker, delivery.

## 2. Architecture

### 2.1 Components

```mermaid
flowchart LR
  subgraph Browser
    SPA[Dashboard SPA]
  end
  subgraph VM[Single VM behind Caddy]
    Caddy[Caddy TLS and HSTS]
    API[api: Fastify]
    PG[(PostgreSQL)]
  end
  GH[(github.com / api.github.com)]
  Sender[Senders and scripts]

  SPA -- cookie __Host-session --> Caddy
  Sender -- Bearer key or ingest URL --> Caddy
  Caddy --> API
  API -- sessions, identities, users --> PG
  API -- code exchange and GET /user only --> GH
  SPA -. top-level redirect .-> GH
```

### 2.2 Login

```mermaid
sequenceDiagram
  autonumber
  actor Op as Operator
  participant B as Browser (SPA)
  participant A as API
  participant G as GitHub
  participant D as PostgreSQL

  Op->>B: Click "Sign in with GitHub"
  B->>A: GET /api/v1/auth/github/login
  A->>A: state, PKCE verifier and challenge
  A-->>B: 302 to GitHub authorize (state, code_challenge S256)<br/>Set-Cookie __Host-oauth=state.verifier (httpOnly, 10 min)
  B->>G: authorize
  G-->>B: 302 to /api/v1/auth/github/callback?code&state
  B->>A: GET callback (cookie __Host-oauth)
  A->>A: state == cookie state? else deny (state_mismatch)
  A->>G: POST access_token (code, code_verifier)
  G-->>A: access token
  A->>G: GET /user
  G-->>A: id, login
  A->>D: identity (github, id) to user_id
  alt no linked identity
    A-->>B: 302 /?login=denied (no session, cookie cleared)
  else linked
    A->>D: INSERT session (token hash, device label)
    A-->>B: 302 /#/admin<br/>Set-Cookie __Host-session (httpOnly, 30 d), delete __Host-oauth
  end
```

### 2.3 An authenticated request

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as PostgreSQL

  B->>A: POST /api/v1/sources (cookie, Origin, x-requested-with)
  alt Authorization: Bearer present
    A->>D: findApiKey (existing path)
  else cookie present
    A->>A: unsafe method? check Origin and x-requested-with
    A->>D: findSessionByTokenHash
    A->>A: sessionState(row, now) must be active
    A->>D: touchSession (at most once a minute)
  else neither
    A-->>B: 401 UNAUTHORIZED
  end
  A->>A: handler(userId), unchanged
  A-->>B: 201
```

### 2.4 Session lifecycle

```mermaid
stateDiagram-v2
  [*] --> active: login
  active --> active: request (last_seen_at moves forward)
  active --> expired_idle: no request for 7 days
  active --> expired_absolute: 30 days after login
  active --> revoked: logout or revoke
  expired_idle --> [*]: retention purge
  expired_absolute --> [*]: retention purge
  revoked --> [*]: retention purge after 1 day
```

### 2.5 Data model

```mermaid
erDiagram
  users ||--o{ api_keys : owns
  users ||--o{ sessions : has
  users ||--o{ user_identities : "is known as"
  users ||--o{ sources : owns
  users ||--o{ endpoints : owns
  users {
    uuid id PK
    text email UK
  }
  sessions {
    uuid id PK
    uuid user_id FK
    text token_hash UK
    text device_label
    timestamptz created_at
    timestamptz last_seen_at
    timestamptz expires_at
    timestamptz revoked_at
  }
  user_identities {
    uuid id PK
    uuid user_id FK
    text provider
    text subject
    text label
    timestamptz created_at
  }
```

`UNIQUE (provider, subject)` on `user_identities`; `provider` is `text` with `CHECK (provider IN ('github'))` (ADR 10: text plus CHECK, no enum).

## 3. Contracts

### 3.1 HTTP

All under `/api/v1`. Status codes use the existing error registry; one new code, `FORBIDDEN` (403), is added for CSRF refusals.

| Method and path               | Auth                     | Request                                | Success                                                 | Failures                                                     |
| ----------------------------- | ------------------------ | -------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------ |
| `GET /auth/config`            | none                     | none                                   | `200 { github: boolean, keyLogin: boolean }`            | none                                                         |
| `GET /auth/session`           | cookie or Bearer         | none                                   | `200 { user: { id, email }, via: 'session' \| 'key' }` | `401 UNAUTHORIZED`                                           |
| `POST /auth/logout`           | cookie                   | none                                   | `204`, cookie cleared                                   | `403 FORBIDDEN` (CSRF). Always `204` when there is no session |
| `GET /auth/github/login`      | none                     | none                                   | `302` to GitHub, sets `__Host-oauth`                    | `404 NOT_FOUND` when GitHub login is not configured          |
| `GET /auth/github/callback`   | `__Host-oauth`           | `code`, `state` (query)                | `302 /#/admin`, sets `__Host-session`                   | `302 /?login=denied` or `/?login=failed`, never a body        |
| `GET /sessions`               | cookie or Bearer         | none                                   | `200 { items: [{ id, deviceLabel, createdAt, lastSeenAt, current }] }` | `401`                                  |
| `DELETE /sessions/:id`        | cookie or Bearer         | none                                   | `204`                                                   | `404` for a session that is not the caller's, `403` (CSRF)   |

`GET /auth/github/login` and the callback are top-level navigations, so they are exempt from the `Origin` and header checks (they change no application state and carry no cookie that authorises anything). Everything else that changes state is protected.

### 3.2 Cookies

| Cookie           | Value                            | Attributes                                                                  |
| ---------------- | -------------------------------- | --------------------------------------------------------------------------- |
| `__Host-session` | 32 random bytes, base64url       | `HttpOnly; Secure; SameSite=Lax; Path=/`, no `Domain`, `Max-Age=2592000`    |
| `__Host-oauth`   | `state.verifier`, both base64url | `HttpOnly; Secure; SameSite=Lax; Path=/`, `Max-Age=600`, deleted on callback |

### 3.3 Configuration (`core/shared/config`, the only place `process.env` is read)

| Variable               | Type / default      | Rule                                                                                         |
| ---------------------- | ------------------- | -------------------------------------------------------------------------------------------- |
| `GITHUB_CLIENT_ID`     | string, optional    | With the secret: all-or-none.                                                                |
| `GITHUB_CLIENT_SECRET` | `Secret`, optional  | Never logged (rules T3).                                                                     |
| `PUBLIC_URL`           | URL, optional       | Required when the GitHub variables are set. Must be `https` unless `NODE_ENV` is not production. Its origin is the `Origin` the API accepts. |
| `ALLOW_KEY_LOGIN`      | bool, default `true` | Whether the dashboard offers "paste an API key". Break-glass: set `true` again to recover.   |

With none of them set, `auth/config` answers `{ github: false, keyLogin: true }` and nothing else changes.

### 3.4 TypeScript interfaces

```ts
// packages/core/src/shared/session.ts  (impure: randomness and hashing)
generateSessionToken(): { token: string; hash: string };
hashSessionToken(token: string): string;            // SHA-256, hex
generatePkce(): { verifier: string; challenge: string };  // S256
generateOauthState(): string;                       // 32 bytes base64url

// packages/core/src/identity/domain/  (pure: time and input come in as arguments)
sessionState(row: { createdAt: number; lastSeenAt: number; expiresAt: number; revokedAt: number | null },
             now: number): 'active' | 'expired_idle' | 'expired_absolute' | 'revoked';
shouldTouch(lastSeenAt: number, now: number): boolean;      // true if older than one minute
isSameOrigin(originHeader: string | undefined, publicUrl: string): boolean;
hasCsrfHeader(value: string | undefined): boolean;          // exactly 'webhook-lab'
deviceLabel(userAgent: string | undefined): string;         // 'Safari on macOS', capped at 60, else 'Unknown device'
SESSION = { IDLE_MS, ABSOLUTE_MS, TOUCH_MS, MAX_AGE_SECONDS } as const;

// packages/db/src/sql/sessions.ts and identities.ts
createSession(db, v: { userId; tokenHash; deviceLabel; expiresAt: Date }): Promise<SessionRow>;
findSessionByTokenHash(db, tokenHash): Promise<SessionRow | undefined>;
touchSession(db, id, at: Date): Promise<void>;                         // guarded UPDATE
revokeSession(db, userId, id): Promise<boolean>;
revokeSessionByTokenHash(db, tokenHash): Promise<boolean>;
listSessions(db, userId): Promise<SessionRow[]>;
deleteStaleSessions(db, before: Date): Promise<number>;
findIdentity(db, provider, subject): Promise<{ userId: string } | undefined>;
linkIdentity(db, v: { userId; provider; subject; label }): Promise<'linked' | 'already_linked'>;
unlinkIdentity(db, provider, subject): Promise<boolean>;

// apps/api/src/github.ts  (the one file allowed to make outbound requests)
interface GithubPort {
  exchangeCode(v: { code: string; verifier: string; redirectUri: string }):
    Promise<{ ok: true; accessToken: Secret } | { ok: false }>;
  fetchUser(accessToken: Secret): Promise<{ ok: true; id: string; login: string } | { ok: false }>;
}
```

`createdAt`, `lastSeenAt` and so on are epoch milliseconds in the pure functions (rules 2: no `Date`, no `Date.now()` in the domain). The SQL layer converts.

## 4. Work breakdown

### PR 2. Schema and SQL (`db`)

**Files:** `packages/db/src/schema/index.ts`, one generated migration, `packages/db/src/sql/sessions.ts`, `identities.ts`, `index.ts` exports, `sessions.int.test.ts`, `identities.int.test.ts`.

**Steps (tests first, Testcontainers, never a mocked database):**

1. Write failing tests: create then find by hash; touch moves `last_seen_at` only when older than the interval (guarded `UPDATE ... WHERE last_seen_at < $at - interval`); revoke is idempotent and scoped to the owner; `listSessions` is per user; `deleteStaleSessions` removes expired and long-revoked rows and leaves live ones; `findIdentity` returns the user; `linkIdentity` is `already_linked` on the same `(provider, subject)` even for a different user; the `provider` CHECK rejects an unknown provider; deleting a user's rows respects the foreign keys.
2. Add the two tables to the schema, run `drizzle-kit generate`, **read the SQL**, commit it (never edit it afterwards, never `push`).
3. Implement the SQL modules; every state change is one guarded statement.

**Done when:** `pnpm test:int` passes, the `migrations` CI job (migrate from empty plus the drift check) passes, nothing outside `db` changed.

### PR 3. Core (`core`)

**Files:** `packages/core/src/shared/session.ts` (+ test), `packages/core/src/identity/domain/{session-policy,csrf,device-label}.ts` (+ tests), `index.ts` exports.

**Tests first, mostly pure and property-based (`fast-check` is already a dependency):**

- `sessionState`: active at creation; `expired_idle` at exactly 7 days since last seen and not one millisecond before; `expired_absolute` at 30 days even when recently seen; `revoked` wins over everything; monotonic: once not active, a later `now` is never active again.
- `shouldTouch`: false inside a minute, true at and after it.
- `generateSessionToken`: 43 base64url characters, unique across many draws, `hashSessionToken(token) === hash`, hashes are 64 hex characters and never contain the token.
- `generatePkce`: the challenge equals `base64url(sha256(verifier))`; verified against the **RFC 7636 appendix B vector**; verifier length within 43 to 128.
- `isSameOrigin`: equal origins pass; different scheme, host or port fail; missing header fails; path and trailing slash in `PUBLIC_URL` are ignored.
- `deviceLabel`: Safari, Chrome, Firefox and Edge on macOS, Windows, Linux, iOS and Android; `undefined` and garbage give `Unknown device`; never longer than 60 characters; never contains the raw string.

**Done when:** `pnpm test:cov` still meets the 90% line and branch floor on `core/**/domain`.

### PR 4. API sessions (`api`)

**Files:** `apps/api/package.json` (`@fastify/cookie`), `packages/core/src/shared/config.ts` (+ test), `errors.ts` (`FORBIDDEN`), `apps/api/src/auth.ts`, `apps/api/src/routes/auth.ts`, `routes/sessions.ts`, `app.ts` (cookie plugin, redact list), `server.ts`, integration tests.

**Behaviour:**

```text
authenticate(req):
  if Authorization header present:
      existing Bearer path                      (the Bearer key wins when both are sent)
  else if cookie __Host-session present:
      if method is unsafe: require isSameOrigin(Origin, PUBLIC_URL) and hasCsrfHeader(x-requested-with), else 403
      row = findSessionByTokenHash(hash(cookie))
      if !row or sessionState(row, now) != 'active': 401
      if shouldTouch(row.lastSeenAt, now): touchSession
      return row.userId
  else 401
```

**Tests first (real app, real database):**

- Config: GitHub variables all-or-none; `PUBLIC_URL` required with them; `https` required in production; none set is valid and reports `keyLogin: true`.
- Cookie session authenticates an existing management route; an unknown, expired (idle and absolute) and revoked session each give `401` with the same body (no oracle).
- Bearer still works, and wins when a stale cookie is also sent.
- CSRF: a cookie `POST` with no `Origin`, a foreign `Origin`, or no `x-requested-with` is `403` and changes nothing; the same request with a Bearer key succeeds; `GET` needs neither; no management `GET` changes state (asserted by running every route in the table).
- `logout` revokes and clears the cookie; a second call is still `204`; the revoked cookie then gets `401`.
- `GET /sessions` lists only the caller's sessions and flags the current one; `DELETE /sessions/:id` of someone else's session is `404`.
- Logs and the redact list: no cookie value, no `set-cookie`, appears in captured log lines.
- The application with no GitHub configuration passes the **entire existing integration suite unchanged**.

**Done when:** the full integration project and `pnpm check` pass.

### PR 5. GitHub login (`api`)

**Files:** `apps/api/src/github.ts`, `routes/github-auth.ts`, `metrics.ts` (`auth_logins_total{result}`), `eslint.config.js` (the narrow exception), `docs/rules.md` (rule 16 amended), tests including a fake `GithubPort`.

**Constraints on `github.ts`:** two constant hosts; no part of any URL, header or body that picks the destination comes from a request; `redirect: 'error'`; `AbortSignal.timeout`; a response size cap; every response parsed with Zod; the access token is a `Secret` and is dropped after `fetchUser`.

**Tests first (a fake port, so CI never calls GitHub):**

- `login` returns a `302` to `github.com/login/oauth/authorize` with `client_id`, `redirect_uri` built from `PUBLIC_URL`, `state`, `code_challenge` and `code_challenge_method=S256`; it sets `__Host-oauth` with the required attributes; it is `404` when not configured.
- `callback` success: the state matches, the verifier is sent to the port, an identity exists, a session row is created with a device label, `__Host-session` is set with every attribute, `__Host-oauth` is deleted, and the redirect is exactly `/#/admin`.
- Failure matrix, each with **no session created and no detail in the response**: missing state cookie; mismatched state; replayed state (second use); missing `code`; port failure on exchange; port failure on `/user`; a GitHub id with **no linked identity** (also asserts no `users` or `user_identities` row was created by the attempt).
- A login for a second, different GitHub id never reaches the first user's data.
- `auth_logins_total` increments with the right `result` label.
- The lint override: a test asserts that `fetch` in any other file still fails the rule.

**Done when:** every test above passes and `rules.md` rule 16 names the exception and the reason.

### PR 6. Web (`web`)

**Files:** `apps/web/src/api.ts`, `App.tsx`, a sign-in component, `Sessions.tsx` (or a section of a keys page), `session.ts`, tests.

**Behaviour:**

- On load the app calls `GET /auth/config` then `GET /auth/session`. A `401` shows the sign-in screen; a `200` shows the dashboard. There is no state held in `sessionStorage` for cookie sessions.
- The sign-in screen shows **Sign in with GitHub** (a plain link to `/api/v1/auth/github/login`) when `github` is true, and the key field only when `keyLogin` is true. `?login=denied` and `?login=failed` show a short message.
- Every unsafe request adds `x-requested-with: webhook-lab`. `Authorization` is sent only if a key was pasted.
- Sign out calls `POST /auth/logout`, then shows sign-in.
- A **Sessions and keys** page: list sessions (device label, created, last seen, "this device") with revoke; list API keys (name, prefix, created, last used) with create (shown once, Copy) and revoke. The API routes for keys already exist.

**Tests first (component tests with a stubbed `fetch`):** each combination of `github` and `keyLogin`; the boot probe; the denied message; the header on unsafe calls and its absence on `GET`; sign out; a `401` mid-session returns to sign-in; the new key is shown once and then gone; revoke removes the row.

### PR 7. Security headers (`api`)

An `onSend` hook adds, to HTML and API responses:

```text
Content-Security-Policy: default-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self';
                         style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'
X-Content-Type-Options: nosniff
Referrer-Policy: same-origin
```

`style-src 'unsafe-inline'` is for style attributes only; scripts stay `'self'`. HSTS is added in the `Caddyfile`. **Tests first:** the headers are present on `/`, on an asset, on a JSON route and on a `404`; the CSP has no `unsafe-eval` and no `script-src` weaker than `'self'`; the built page still loads (the existing e2e smoke test). **Risk:** a CSP that is too strict breaks the page silently, so this PR includes a smoke check that the built `index.html` executes under the policy.

### PR 8. Operations (`ci`)

- `apps/api/src/scripts/create-api-key.ts`: takes `--user <email-or-id>`, **refuses to create a user** unless `--new-user` is passed.
- `apps/api/src/scripts/link-identity.ts` (+ test): resolves the email or id to an existing user **at link time**, fails if none, refuses an identity linked elsewhere, optionally `--github-login <name>` to look the numeric id up.
- `deploy/create-key.sh`, `deploy/link-github.sh`: one short command each, copied by the deploy workflow, shellchecked in CI.
- `docs/deploy.md`: the OAuth app steps (exact callback, wildcard off, no scopes), the new variables, the rollout order, the recovery table.
- The retention job also purges stale sessions.

### PR 9. Crawler-readable showcase (independent of the rest)

The headline, the four steps and a short description go into the static `index.html`, with proper `<meta name="description">` and Open Graph tags. The live numbers stay client-side. **Test first:** a unit test reads the built `index.html` and asserts the headline, the four step titles and the Open Graph tags are present without running any script.

## 5. Test matrix

| Layer           | What it proves                                                | Where                                       |
| --------------- | ------------------------------------------------------------- | ------------------------------------------- |
| Pure and property | Session policy, PKCE, device label, origin check            | `core/**/*.test.ts`                         |
| SQL             | Guarded updates, uniqueness, expiry, retention, no cross-user | `db/**/*.int.test.ts` (Testcontainers)      |
| Route           | Cookie auth, CSRF, login callback matrix, logout, no leakage  | `api/**/*.int.test.ts` with a fake GitHub   |
| Regression      | The whole existing suite passes with auth unconfigured        | existing suites, unchanged                  |
| Component       | Sign-in modes, probe, headers, sessions page                  | `web/**/*.test.tsx`                         |
| Lint            | `fetch` allowed in exactly one file                           | ESLint plus a rule test                     |
| E2E smoke       | The built page still loads under the CSP                      | `tests/e2e`                                 |
| Manual (once)   | A real GitHub sign-in in a private window                     | rollout step 4                              |

## 6. Rollout (after the PRs are merged and deployed)

Order matters; each step is reversible.

1. **Deploy** with nothing configured. Verify nothing changed: dashboard, showcase, ingest and qr-studio events.
2. **Create the GitHub OAuth app** (Settings, Developer settings, OAuth Apps). Callback `https://<host>/api/v1/auth/github/callback`, wildcard matching **off**, no scopes. Keep the client id and secret out of the chat; they go straight into the VM's `.env`.
3. **Configure the VM:** `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `PUBLIC_URL`. Restart the api. Nobody can sign in yet (no identity).
4. **Find your numeric GitHub id** (`https://api.github.com/users/<login>`, field `id`) and run `./link-github.sh <your-email> <id>`.
5. **Sign in** in a private window. Confirm your sources and events are there (same user).
6. **Sign in from a second browser.** Only then set `ALLOW_KEY_LOGIN=false`. Keep an SSH session open until step 6 succeeds.

**Rollback at any point:** unset the GitHub variables or set `ALLOW_KEY_LOGIN=true`. The new tables are additive and harmless when unused; dropping them is a later contract migration.

## 7. Risks and how each is handled

| Risk                                                 | Handling                                                                                           |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| The CSP breaks the page                              | Dedicated PR, smoke check that executes the built page, headers added last.                        |
| A cookie flag is wrong and silently weakens the session | The attribute set is one pure function with its own tests, and route tests assert every attribute on every `Set-Cookie`. |
| `__Host-` cookies need HTTPS                         | Production is behind Caddy. Local development keeps the key flow, so nothing depends on cookies over plain HTTP. |
| Locked out after turning the key login off           | The rollout keeps an SSH session open; `ALLOW_KEY_LOGIN=true` is a one-line recovery; API keys keep working throughout. |
| The new outbound client becomes an SSRF path         | Two constant hosts, no redirects, one allowed file, a test that other files still fail the lint rule. |
| A login creates a user by accident                   | The callback has no insert path for users or identities; a test asserts no row appears on denial.  |
| Review fatigue from nine PRs                         | Each is small, ships dark, and has a one-line "done when".                                          |

## 8. Definition of done

- Every row in section 0 is merged and deployed, with `pnpm check` and the integration project green on each.
- A real GitHub sign-in worked in a private window, and a second browser, before the key login was turned off.
- No cookie value, code, state or token appears in any log line (tested).
- ADR 15, `rules.md` (rule 16 exception, rule 19 redact list), `docs/deploy.md` and the README describe the system as it is.
- Section 0 of this file is updated to reflect what shipped, and any divergence from the ADR is recorded in the ADR.

## 9. Where the build differed from this plan

Recorded so the plan stays honest. None of these change a decision in the ADR.

- **`auth/session` and the sessions routes** are in the management group (the general rate limit), not the tighter `auth/*` budget, which applies to the two GitHub routes. `POST /auth/logout` is a plain route outside the authenticator (it must succeed with a dead session) and is not in the OpenAPI document.
- **`app.ts` was over the 300 line cap twice**, so the error handler (PR 4) and then the ingest route (PR 5) moved to their own modules. No behaviour changed; the existing tests are the proof.
- **Two more SQL functions than listed:** `revokeAllSessions` ("sign out everywhere", for the runbook) and `findUserByRef` (id or email, never creating). `listSessions` takes the current time, and `deleteStaleSessions` takes `now` and an idle cut-off.
- **Config:** a blank value for the GitHub settings reads as not set, because compose passes an unset variable as an empty string (found while wiring compose in PR 8).
- **The CSP guard found a real bug** (PR 7): Vite inlined a font as a `data:` url, which `font-src 'self'` blocks. `assetsInlineLimit` is now `0`.
- **The dashboard gained an "Access" page** (sessions and API keys), a rail item beside Events, Deliveries, Sources and Endpoints.
- **A failed sign-in lands on `/?login=denied` or `/?login=failed`** (a query before the hash), which the sign-in screen explains and then removes from the address.
- **The login lookup** (`--github-login`) lives in `apps/api/src/github.ts`, the one file allowed to call `fetch`, so the exception stays one file wide.

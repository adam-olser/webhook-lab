# Webhook Lab — type-check, commit and codebase rules

Companion to `webhook-lab-architecture-plan.md`. Every rule names what enforces it. A rule enforced only by review is a smell: promote it to a lint rule when it is violated twice.

## 1. Type checking

### 1.1 `tsconfig.base.json` (shared by every package)

| Option | Value | Why |
|---|---|---|
| `strict` | true | baseline |
| `noUncheckedIndexedAccess` | true | `arr[i]` and record lookups are `T \| undefined` |
| `exactOptionalPropertyTypes` | true | `{ a?: string }` cannot hold an explicit `undefined` |
| `noImplicitOverride` | true | |
| `noFallthroughCasesInSwitch` | true | |
| `noImplicitReturns` | true | |
| `noUnusedLocals`, `noUnusedParameters` | true | knip covers exports |
| `verbatimModuleSyntax` | true | explicit `import type` |
| `isolatedModules` | true | |
| `noUncheckedSideEffectImports` | true | |
| `skipLibCheck` | false in CI | catches bad dependency typings early |
| `composite` + project references | true | `tsc -b` builds the graph incrementally |

Each package extends the base and lists its references (`core` ← `db` ← `apps/*`). `web` has its own DOM config.

### 1.2 ESLint (flat config, `typescript-eslint` `strictTypeChecked` + `stylisticTypeChecked`)

Errors (not warnings) for:

- `no-explicit-any`, all `no-unsafe-*`, `no-non-null-assertion`
- `no-floating-promises`, `no-misused-promises`, `await-thenable`
- `switch-exhaustiveness-check` (every `switch` over a union is exhaustive)
- `consistent-type-imports`, `consistent-type-assertions` (no `as` on object literals, no angle-bracket casts)
- `ban-ts-comment`: `@ts-ignore` banned; `@ts-expect-error` only with a description
- `no-unnecessary-condition`, `prefer-readonly`, `restrict-template-expressions`
- `import/no-default-export` (except config files), `no-restricted-imports` (see §3), `no-restricted-globals`/`no-restricted-syntax` for the domain override (§3 rule 2)

### 1.3 Type rules for the code itself

| # | Rule | Enforced by |
|---|---|---|
| T1 | **Parse, don't validate.** Zod at every trust boundary: HTTP bodies and queries, env, job payloads, `jsonb` columns read back, raw SQL rows, receiver responses. Inside the boundary, types are trusted. | review + `no-unsafe-*` |
| T2 | Types are **inferred from Zod schemas** (`z.infer`), not hand-written twice. | review |
| T3 | **Branded IDs** (`DeliveryId`, `EventId`, `EndpointId`, `SourceId`) and a `Secret` type whose `toString`/`toJSON` return `[redacted]`. Plain `string` never crosses a module boundary as an ID. | type tests (T7) |
| T4 | **Discriminated unions** for states and outcomes (`Outcome`, `DeliveryStatus`, decisions). No boolean-flag pairs, no optional fields that only exist in one state. | `switch-exhaustiveness-check` |
| T5 | **Raw SQL is not type-checked by the compiler**, so every raw query goes through a helper that parses rows with a Zod schema. No `as Row[]`. | `consistent-type-assertions` + review |
| T6 | Domain functions are total: expected failures are return values (`Outcome`, `Decision`), not exceptions. | review |
| T7 | Public types of `core` have `expectTypeOf` tests (for example `DeliveryId` is not assignable to `EventId`). `vitest --typecheck` runs in the unit job. | CI `unit` |
| T8 | No `enum`; use `as const` objects or unions. No `namespace`. No `Function`, `Object`, `{}` types. | ESLint |
| T9 | `catch (e: unknown)` always, narrowed before use. | `useUnknownInCatchVariables` (in `strict`) |
| T10 | Exports are used: `knip` reports unused files, exports and dependencies. Advisory until Phase 2, blocking after. | CI `static` |

CI gate: `tsc -b` (no emit errors), `eslint --max-warnings 0`, `vitest --typecheck`.

## 2. Commit rules

### 2.1 Format (Conventional Commits 1.0)

```text
<type>(<scope>): <subject>

<body: why, not what; wrap at 72>

<footer: BREAKING CHANGE: …  |  Refs: #123>
```

- **Types:** `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `build`, `ci`, `chore`, `revert`.
- **Scopes (closed list, `scope-enum`):** `api`, `worker`, `web`, `core`, `db`, `delivery`, `ingestion`, `routing`, `identity`, `ci`, `deps`, `docs`, `e2e`. Scope is required for `feat`, `fix`, `refactor`, `perf`, `test`.
- **Subject:** imperative mood, lower-case start, no trailing period, 72 characters or fewer.
- **Body:** required when the change is not obvious from the diff (every `fix`, every migration, every behaviour change).
- **Breaking change:** `!` after the scope or a `BREAKING CHANGE:` footer. For this project: any API contract, signature scheme, or destructive migration.

Examples:

```text
fix(delivery): bound lease takeover by attempt_limit

A worker that dies on a poison payload was reclaimed forever. The claim
now moves the delivery to failed when attempt_count reaches the limit.

test(delivery): add failing test for replay attempt budget
feat(db): add attempt_limit and pending_trigger to deliveries
```

### 2.2 Granularity and history

- **Atomic:** one logical change per commit; the build and tests pass at every commit that lands on `main`.
- **A migration is committed with the schema change and the code that needs it.** Destructive steps (drop, rename, tighten) are a separate, later commit (expand/contract).
- **Red/green commits are fine on a branch** (`test(...)` then `fix(...)`); the PR is **squash-merged**, so `main` has one conventional commit per PR.
- **Linear history on `main`:** squash merge only, no merge commits, no force-push, no direct pushes.
- **Branches:** short-lived, `<type>/<short-desc>` (for example `fix/replay-attempt-budget`), rebased on `main` before merge. Maximum size target: about 400 changed lines, excluding generated migrations and lockfile.
- **Never commit:** `.env*`, keys, dumps, or generated files that are not source (build output). Generated migrations are committed after review.

### 2.3 Enforcement (hooks are convenience; CI is the gate)

| Check | Local (`lefthook`) | CI |
|---|---|---|
| Message format and scope list | `commit-msg`: commitlint | commitlint over every commit in the PR |
| PR title (becomes the squash commit) | n/a | semantic-pull-request check with the same scopes |
| Lint and format changed files | `pre-commit`: eslint `--fix`, prettier | `static` job |
| Secrets | `pre-commit`: gitleaks on staged files | `security` job: gitleaks on history |
| Typecheck, architecture, unit | `pre-push`: `pnpm check` | `static`, `architecture`, `unit` |
| Protected `main` | n/a | required checks, up to date branch, no force-push, linear history, squash only |

Versioning: no release tooling. Tag `v0.<phase>.0` when a phase is done.

## 3. Codebase rules

| # | Rule | Enforced by |
|---|---|---|
| **Structure and layering** | | |
| 1 | Dependency direction: `apps → db → core`; inside core `app → domain → shared`. `core` never imports `db`, `fastify`, `bullmq`, `undici`, `drizzle-orm`. `apps/api` and `apps/worker` never import each other. | dependency-cruiser |
| 2 | **Domain is pure:** no I/O, no `Date`/`Date.now()`, no `Math.random()`, no `process.env`, no logging. Time and randomness come in as arguments or ports. | ESLint override on `core/**/domain` |
| 3 | Apps are composition roots: parse input, call one use case, map the result. No business rules in routes or job handlers. | review |
| 4 | Cross-context access only through the context's `index.ts`; no deep imports. No cycles. | dependency-cruiser |
| 5 | kebab-case file names, PascalCase types, camelCase values, SCREAMING_SNAKE for error codes. Soft limit 300 lines per file. | ESLint (`max-lines` warn) |
| 6 | Constructor/function parameters for dependencies; one hand-written composition root per app. No DI container, no service locator, no module-level singletons holding connections. | review |
| **Errors** | | |
| 7 | Expected outcomes are values. `AppError(code, details?)` is thrown only for exceptional cases; codes are stable and live in one registry in `core/shared/errors`. The API error handler is the only place that maps errors to HTTP. | review + test |
| 8 | A worker job handler never throws for an expected failure (network error, non-2xx, SSRF block); it records the outcome. Only infrastructure faults may throw. | worker integration tests |
| 9 | No empty `catch`; a catch logs, records, or rethrows. Never return internal errors or SQL to clients. | `no-empty`, route tests |
| **Data and SQL** | | |
| 10 | Migrations are generated by `drizzle-kit generate`, reviewed as SQL, never edited after merge, forward-only, expand/contract. `drizzle-kit push` is never used. | CI `migrations` |
| 11 | Raw SQL lives in `packages/db/src/sql/`, is parameterised only (no string concatenation), and its rows are Zod-parsed (T5). | ESLint `no-restricted-syntax` on template-literal SQL outside that folder |
| 12 | State changes are a **single guarded `UPDATE … WHERE … RETURNING`**. No read-then-write for deliveries. | SQL tests |
| 13 | Status columns are `text` + `CHECK`. Timestamps are `timestamptz`. Scheduling uses the database `now()`. | schema review, SQL tests |
| 14 | No hard deletes except the retention job. Archive with `archived_at`. | review |
| 15 | A new index needs a justification: a constraint, or an `EXPLAIN (ANALYZE, BUFFERS)` plan in the PR (mandatory from Phase 7). | review |
| **Security and logging** | | |
| 16 | All outbound HTTP goes through the SSRF-safe sender in `apps/worker/src/http`. `undici`, global `fetch`, `node:http`, `node:https` are banned elsewhere (tests excepted). One exception: `apps/api/src/github.ts` may call `fetch`, for the dashboard's GitHub sign-in only, to two constant hosts, with no redirects, a timeout, a size cap and every response parsed (ADR 15). The other exception is `packages/client`, the published client for the API, which runs on other people's machines and talks to the server they name. | ESLint `no-restricted-imports`/globals |
| 17 | `process.env` is read only in `core/shared/config` (one Zod schema, parsed once at startup, process exits on failure). `packages/client` reads its own environment, for the same reason as rule 16. | ESLint `no-restricted-properties` |
| 18 | Secrets use the `Secret` type, are decrypted at the point of use, and compared with `crypto.timingSafeEqual` through one helper. | type tests + review |
| 19 | One central Pino `redact` list. Never log request or response bodies, `Authorization`, `Cookie` and `Set-Cookie`, signature headers, secrets, session tokens, or the ingest key (redact it in URLs). Header storage is allowlist-only. | route tests (test 13) |
| 20 | Timeouts on every outbound call and every queue/DB wait that can hang. Batch sizes are bounded (no `Promise.all` over a user-sized list). | review |
| **API** | | |
| 21 | Every route has input and output schemas (Zod → OpenAPI), uses the shared error shape, and is under `/api/v1`. Secrets are returned once, at creation. | OpenAPI snapshot, route tests |
| 22 | List endpoints use opaque cursors on `(received_at, id)`; default page 50, maximum 200. | route tests |
| **Async and concurrency** | | |
| 23 | Everything that can run twice is idempotent: enqueue, job handler, sweeper, dispatcher. The claim query decides; BullMQ job IDs are an optimisation, never the guard. | concurrency tests |
| 24 | Graceful shutdown is registered in the composition root (`worker.close()`, drain the HTTP server, close pools). | worker integration test |
| **Testing** | | |
| 25 | Tests sit next to the source (`x.test.ts`); integration tests are `*.int.test.ts` in their own Vitest project. The database is never mocked. | Vitest projects |
| 26 | No `.only`, no `.skip` or `it.todo` for in-scope behaviour on `main`, no sleeps. | `vitest/no-focused-tests`, `no-disabled-tests` |
| 27 | Every bug fix starts with a failing test. | review |
| **Dependencies and docs** | | |
| 28 | Standard library and platform first; a new dependency needs a one-line justification in the PR. Lockfile committed; Actions pinned by SHA. | review, dependency-review |
| 29 | Comments say *why*. `TODO` carries an issue reference, `TODO(#12)`. | ESLint `no-warning-comments` (pattern) |
| 30 | A decision that changes a rule here gets an ADR and an edit to this file in the same PR. | review |

## 4. Repo-root `CLAUDE.md` (copy into the repo at Phase 0)

```markdown
# Webhook Lab — agent rules
- Read docs/architecture.md and docs/rules.md before changing code.
- TDD: write the failing test first (domain: unit/property; SQL: Testcontainers, never mock the DB).
- Layering: apps -> db -> core; core/domain is pure (no I/O, Date, Math.random, process.env).
- Delivery state changes are one guarded UPDATE ... RETURNING. PostgreSQL owns state; BullMQ only moves IDs.
- Outbound HTTP only via apps/worker/src/http (SSRF-safe). Never log bodies, secrets or the ingest key.
- Zod at every boundary; branded IDs; no any, no `!`, no `as` casts, no @ts-ignore.
- Migrations: drizzle-kit generate, review SQL, forward-only, expand/contract. Never `push`.
- Commits: Conventional Commits with a scope from the closed list; squash-merge PRs.
- Before finishing: `pnpm check` (typecheck, lint, architecture, unit) and the relevant integration project.
```

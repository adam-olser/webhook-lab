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

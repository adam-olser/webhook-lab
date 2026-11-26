# 10. Drizzle, generated migrations, text+CHECK

Status: accepted

## Context

The schema is the main learning target; constraints must be visible SQL.

## Decision

Drizzle ORM with `drizzle-kit generate`/`migrate`, never `push`. Migrations are reviewed as SQL, forward-only, expand/contract. Keys are `uuidv7()`, times `timestamptz`, status columns `text` + `CHECK`, soft delete with `archived_at`. Raw SQL lives in `packages/db/src/sql/` and its rows are Zod-parsed. PostgreSQL 18 is pinned; 19 is an upgrade exercise.

## Consequences

Every constraint has a rejecting test (Phase 1).

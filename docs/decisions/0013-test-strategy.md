# 13. Test strategy: real database, fakes only for ports

Status: accepted

## Context

Mocked databases hid the v2 locking and claim bugs.

## Decision

Anything that checks SQL runs against real PostgreSQL (and Redis for queue behaviour) via Testcontainers with a template database. Fakes exist only for Clock, Random, Queue and HttpSender. Domain logic gets unit and fast-check property tests; the pure transition table also drives the SQL tests. Integration tests are `*.int.test.ts` in their own Vitest project. A walking skeleton e2e is green before features are thickened.

## Consequences

No sleeps, no `.only`, no skipped in-scope tests. Every bug fix starts with a failing test.

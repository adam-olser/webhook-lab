# 1. PostgreSQL owns delivery state; BullMQ only moves IDs

Status: accepted

## Context

Delivery state must survive Redis loss, double enqueue and worker crashes.

## Decision

All state lives in PostgreSQL. Jobs carry only `{ deliveryId }`. Every state change is one guarded `UPDATE … WHERE … RETURNING`; the database clock (`now()`) owns scheduling. Redis runs with `noeviction` and AOF, but losing it only delays work.

## Consequences

Redis loss is recoverable by the sweeper. Handlers must be idempotent; BullMQ job IDs are an optimisation, never the guard (rules §3.23).

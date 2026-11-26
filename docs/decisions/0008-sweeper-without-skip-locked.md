# 8. Sweeper relies on the claim, not on row locks

Status: accepted

## Context

`FOR UPDATE SKIP LOCKED` in the sweeper released at commit, so it protected nothing.

## Decision

The sweeper (every 30 s) selects due or lease-expired deliveries and enqueues them with unique job IDs. The claim decides who runs. `SKIP LOCKED` stays only in the outbox dispatcher, where the transaction spans the enqueue.

## Consequences

Duplicate jobs are harmless by ADR claim-and-lease. Deterministic job IDs are avoided because they can block re-enqueue.

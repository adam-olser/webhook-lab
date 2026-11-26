# 2. At-least-once delivery with a stable webhook-id

Status: accepted

## Context

Exactly-once over HTTP is impossible: a crash after the send but before the record resends.

## Decision

Guarantee at-least-once. Every send carries `webhook-id` (= delivery id, stable across retries and replay) and `Idempotency-Key`. Docs never claim exactly-once.

## Consequences

Receivers dedupe on `webhook-id`. Duplicates are expected and tested.

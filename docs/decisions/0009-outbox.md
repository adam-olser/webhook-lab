# 9. Transactional outbox (Phase 6)

Status: accepted

## Context

A crash between commit and enqueue loses the enqueue.

## Decision

Write `outbox_messages` in the ingest transaction; a dispatcher publishes them and sets `published_at`. Delayed jobs take their delay from `deliveries.next_attempt_at`.

## Consequences

The sweeper already gives eventual enqueue, so the outbox is mainly a learning exercise. It is built after the sweeper works, and tested with Redis down and a crash-point matrix.

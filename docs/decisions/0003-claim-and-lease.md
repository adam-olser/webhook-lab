# 3. Guarded claim with a time-boxed lease

Status: accepted

## Context

Several workers and a sweeper may race for the same delivery; a worker may die mid-send.

## Decision

Claim is one statement: pending and due, or processing with an expired lease, and `attempt_count < attempt_limit`; it bumps `attempt_count` and sets `locked_until = now() + 60s`. Recording a result is guarded by `status='processing' AND attempt_count = N`; zero rows means another worker took over.

## Consequences

No advisory locks or `FOR UPDATE` held across the HTTP call. A slow send past the lease can be sent twice (see ADR at-least-once).

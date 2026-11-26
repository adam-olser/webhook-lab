# 12. attempt_limit and the replay budget

Status: accepted

## Context

Replay kept `attempt_count`, so a replayed delivery was instantly exhausted; lease takeover of a poison payload looped forever.

## Decision

`deliveries.attempt_limit` is set to `DELIVERY_MAX_ATTEMPTS` at creation. Replay sets `attempt_limit = attempt_count + DELIVERY_MAX_ATTEMPTS`. The claim requires `attempt_count < attempt_limit`; a second guarded statement fails an exhausted delivery. `CHECK (attempt_count >= 0 AND attempt_count <= attempt_limit)`.

## Consequences

Attempt numbers keep growing across replays, so `UNIQUE (delivery_id, attempt_number)` still holds.

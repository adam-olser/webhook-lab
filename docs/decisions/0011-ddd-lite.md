# 11. DDD-lite and where the layers stop

Status: accepted

## Context

Only Delivery has real domain logic; layering everything would be ceremony.

## Decision

Delivery gets `domain/` (pure state machine, retry, classify) and `app/` (use cases, ports). Ingestion and Routing get a small `domain/`. Identity and Inspection are routes, service and repo or raw read SQL. No event sourcing, CQRS bus, DI container or generic `Repository<T>`. Dependencies point `apps → db → core`; `core/domain` is pure.

## Consequences

Enforced by dependency-cruiser and an ESLint override (rules §3.1–3.2).

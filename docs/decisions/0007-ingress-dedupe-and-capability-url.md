# 7. Ingress dedupe and the ingest key as a capability URL

Status: accepted

## Context

Catching a unique violation aborts the transaction; an unsigned source's key is its only auth.

## Decision

Insert events with `INSERT … ON CONFLICT DO NOTHING RETURNING id`, then select the existing row on conflict (`200 duplicate`). The ingest key is a capability URL: redacted from logs, and `external_event_id` is trusted only from signed sources. Respond `202` only after commit; an enqueue failure after commit is logged and the sweeper recovers.

## Consequences

Valid JSON that `jsonb` cannot hold (for example `\u0000`) stores `payload = NULL` and keeps `raw_body`.

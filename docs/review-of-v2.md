# Webhook Lab plan (v2) — review findings

Reviewed 2026-11-26. External doc claims in §18 (PG 19 date, undici/BullMQ behaviour) were not independently verified.

## Will break as written

1. **Retry schedule doesn't match its description (§7).** `base = 1s` gives delays 1, 2, 4 … 64s. The 1-hour cap is never reached and the whole retry window is about 2 minutes. Use `base = 30s` or similar (about 30s to about 1h over 8 attempts).
2. **Replay vs max attempts.** Replay keeps `attempt_count` (already 8 on a failed delivery), so the replayed attempt is #9 and is immediately "exhausted". Add `attempt_limit`; replay sets it to `attempt_count + DELIVERY_MAX_ATTEMPTS`; the claim checks it.
3. **Crash loop.** Lease takeover increments `attempt_count` with no limit check, so a payload that kills the worker is reclaimed forever. Enforce `attempt_limit` in the claim and move the delivery to `failed` when it is hit.
4. **SSRF bypass for IP literals (§8).** Node doesn't call `connect.lookup` for literal IPs (`http://127.0.0.1/`, `http://[::ffff:7f00:1]/`). Layer 1 only checks at create/update. Run the blocklist on the URL host at send time too. Also, Node 20+ happy-eyeballs calls `lookup` with `all: true` and expects an array; test both forms.
5. **Duplicate insert inside a transaction.** "Catch the unique violation" aborts the transaction. Use `INSERT … ON CONFLICT DO NOTHING RETURNING id`, then select the existing row.
6. **Deterministic BullMQ job IDs can block the sweeper.** `${deliveryId}-${n}` collides with a retained completed/failed job and the enqueue is silently ignored. Use unique IDs from the sweeper (the claim is the real guard) or guarantee the handler never throws. The "enqueue 10 duplicates" test needs distinct IDs or BullMQ dedupes before the claim is exercised.

## Contradictions and gaps

- **Ingest key is the only auth for unsigned sources but is called "not a secret".** Treat it as a capability URL, redact it from Pino request logs, and only trust `external_event_id` from signed sources (otherwise anyone can squat `webhook-id`s and cause real events to return `200 duplicate`).
- **Secret rotation has no schema.** Needs `previous_signing_secret_encrypted` + `previous_expires_at`; same for the source verify secret.
- **Request-ID tracing contradicts "jobs carry only `{ deliveryId }`".** Store `request_id` on `events`, look it up in the worker.
- **Worker has no HTTP surface but owns the delivery metrics.** Give it its own metrics port; also move `/metrics` off the public API port.
- **Enqueue failure after commit is unspecified.** If Redis is down, return `202`, log, and let the sweeper recover. Don't return `500` (sender retries into the duplicate path).
- **`\u0000` in JSON breaks the `jsonb` insert.** Wrap it and fall back to `payload = NULL`.
- **Claim ignores the endpoint.** Check `is_active` / `archived_at` after the claim; cancel the delivery if disabled or archived.
- **Attempt `trigger` has no source.** Add `pending_trigger` on `deliveries` or derive it.
- **Missing checks.** `CHECK (status <> 'pending' OR next_attempt_at IS NOT NULL)`; state the initial `pending` / `next_attempt_at = now()` defaults.
- **Sweeper `FOR UPDATE SKIP LOCKED` is a no-op** (lock released on commit before enqueue). Drop it, or hold the transaction across the enqueue.
- **Outbox.** Delayed retries need their delay (`runAt` in the payload, or read `next_attempt_at`). The sweeper already gives eventual enqueue, so the outbox is mainly a learning exercise; say so in the ADR.
- **`Retry-After` above the max falls back to backoff**, which retries earlier than asked. Clamp instead.
- **Response capture:** cancel the body stream after 4 KB or the socket stays held.
- **Event-type filter:** define the extraction field and match rule (exact match).

## Next step

Fold these into the plan as v3 (not done yet).

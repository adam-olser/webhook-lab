# SQL exercises

Five exercises on the Webhook Lab schema (plan v3 §3). Try each one against `pnpm dev:infra` and the traffic emulator (`pnpm traffic`) before reading the solution. `packages/db/src/exercises.int.test.ts` runs every solution below against a seeded database, so they stay correct.

## 1. Success rate per endpoint

For each endpoint: how many deliveries finished, and what share succeeded? Ignore deliveries still in flight.

```sql
SELECT e.name,
       count(*) FILTER (WHERE d.status IN ('succeeded','failed','cancelled')) AS finished,
       round(100.0 * count(*) FILTER (WHERE d.status = 'succeeded')
             / NULLIF(count(*) FILTER (WHERE d.status IN ('succeeded','failed','cancelled')), 0), 1) AS success_pct
  FROM endpoints e
  LEFT JOIN deliveries d ON d.endpoint_id = e.id
 GROUP BY e.id, e.name
 ORDER BY e.name;
```

Why `FILTER` and `NULLIF`: one pass over the join, and an endpoint with nothing finished yields `NULL` instead of a division by zero.

## 2. Stuck deliveries

Which deliveries are `processing` with an expired lease (a worker died)? How long overdue are they? This is the set the sweeper re-queues.

```sql
SELECT id, attempt_count, now() - locked_until AS overdue
  FROM deliveries
 WHERE status = 'processing' AND locked_until < now()
 ORDER BY locked_until;
```

The partial index `deliveries_lease_idx` exists for exactly this predicate (see `docs/perf/phase-7.md`).

## 3. Time between attempts

For every delivery with more than one attempt, show the gap between consecutive attempts. Does it follow the backoff policy (30 s, 1 min, 2 min, ... with jitter)?

```sql
SELECT delivery_id, attempt_number,
       request_started_at - lag(request_started_at) OVER w AS gap
  FROM delivery_attempts
WINDOW w AS (PARTITION BY delivery_id ORDER BY attempt_number)
 ORDER BY delivery_id, attempt_number;
```

The first attempt of each delivery has a `NULL` gap. A window function keeps this to one scan; a self-join would need two.

## 4. Events that reached nobody

Which events produced no delivery at all (no subscription matched the event type)? Group them by type.

```sql
SELECT coalesce(ev.event_type, '(none)') AS event_type, count(*) AS events
  FROM events ev
 WHERE NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.event_id = ev.id)
 GROUP BY 1
 ORDER BY events DESC;
```

`NOT EXISTS` is the anti-join that is safe with `NULL`s; `NOT IN` would silently return nothing if the subquery ever produced a `NULL`.

## 5. Slow endpoints

Median and 95th percentile response time per endpoint over successful attempts, slowest first.

```sql
SELECT e.name,
       percentile_cont(0.5)  WITHIN GROUP (ORDER BY a.duration_ms) AS p50_ms,
       percentile_cont(0.95) WITHIN GROUP (ORDER BY a.duration_ms) AS p95_ms,
       count(*) AS attempts
  FROM delivery_attempts a
  JOIN deliveries d ON d.id = a.delivery_id
  JOIN endpoints e ON e.id = d.endpoint_id
 WHERE a.response_status BETWEEN 200 AND 299
 GROUP BY e.id, e.name
 ORDER BY p95_ms DESC;
```

Averages hide tail latency; `percentile_cont` is an ordered-set aggregate, so it needs `WITHIN GROUP`.

# Phase 7 query plans

Method: `pnpm --filter @webhook-lab/db perf` (1M events, 1M deliveries, 1M attempts, 200k outbox rows, PostgreSQL 18, `EXPLAIN (ANALYZE, BUFFERS)`), once without and once with migration `0003_perf_indexes.sql`.

| Query | Before | After | Index |
|---|---|---|---|
| Sweeper: due or lease-expired deliveries | ~35 ms (seq scan) | ~0.02 ms | `deliveries_due_idx`, `deliveries_lease_idx` (partial, only live rows) |
| Events list, page 1 | ~96 ms | ~0.2 ms | `events_received_idx` |
| Events list, deep page for one source | ~29 ms | ~0.05 ms | `events_source_received_idx` |
| Deliveries of one endpoint (cursor) | ~42 ms | ~0.03 ms | `deliveries_endpoint_created_idx` (replaces `deliveries_endpoint_idx`) |
| Attempts of one delivery | ~0.04 ms | unchanged | the `UNIQUE (delivery_id, attempt_number)` constraint already serves it |
| Outbox: unpublished batch | ~0.1 ms | unchanged | `outbox_unpublished_idx` (partial) |

**Lesson:** the first generated migration used `DESC NULLS LAST`, which does not match the default `ORDER BY ... DESC` (`NULLS FIRST`), so the planner ignored three of the indexes and the plans did not improve. The plans caught it; the migration now uses `.desc().nullsFirst()`.

Raw plans follow.

## Before: constraint and FK indexes only

### sweeper: due or lease-expired deliveries

```text
Limit  (cost=27810.78..27810.78 rows=1 width=24) (actual time=34.459..34.839 rows=0.00 loops=1)
  Buffers: shared hit=7024 read=9370
  ->  Sort  (cost=27810.78..27810.78 rows=1 width=24) (actual time=34.458..34.838 rows=0.00 loops=1)
        Sort Key: next_attempt_at
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=7024 read=9370
        ->  Gather  (cost=1000.00..27810.77 rows=1 width=24) (actual time=34.456..34.835 rows=0.00 loops=1)
              Workers Planned: 2
              Workers Launched: 2
              Buffers: shared hit=7024 read=9370
              ->  Parallel Seq Scan on deliveries  (cost=0.00..26810.67 rows=1 width=24) (actual time=32.375..32.376 rows=0.00 loops=3)
                    Filter: (((status = 'pending'::text) AND (next_attempt_at <= now())) OR ((status = 'processing'::text) AND (locked_until < now())))
                    Rows Removed by Filter: 333333
                    Buffers: shared hit=7024 read=9370
Planning:
  Buffers: shared hit=16 read=1
Planning Time: 0.078 ms
Execution Time: 34.847 ms
```

### events list, page 1 (newest first)

```text
Limit  (cost=30704.56..30710.50 rows=51 width=24) (actual time=95.129..95.640 rows=51.00 loops=1)
  Buffers: shared hit=128 read=10217 written=111
  ->  Gather Merge  (cost=30704.56..147171.15 rows=1000001 width=24) (actual time=95.128..95.637 rows=51.00 loops=1)
        Workers Planned: 2
        Workers Launched: 2
        Buffers: shared hit=128 read=10217 written=111
        ->  Sort  (cost=29704.53..30746.20 rows=416667 width=24) (actual time=92.710..92.712 rows=42.67 loops=3)
              Sort Key: events.received_at DESC, events.id DESC
              Sort Method: top-N heapsort  Memory: 30kB
              Buffers: shared hit=128 read=10217 written=111
              Worker 0:  Sort Method: top-N heapsort  Memory: 30kB
              Worker 1:  Sort Method: top-N heapsort  Memory: 31kB
              ->  Hash Join  (cost=1.45..15803.63 rows=416667 width=24) (actual time=0.301..68.348 rows=333333.33 loops=3)
                    Hash Cond: (events.source_id = sources.id)
                    Buffers: shared hit=96 read=10217 written=111
                    ->  Parallel Seq Scan on events  (cost=0.00..14476.67 rows=416667 width=40) (actual time=0.286..28.146 rows=333333.33 loops=3)
                          Buffers: shared hit=94 read=10216 written=111
                    ->  Hash  (cost=1.20..1.20 rows=20 width=16) (actual time=0.011..0.012 rows=20.00 loops=3)
                          Buckets: 1024  Batches: 1  Memory Usage: 9kB
                          Buffers: shared hit=2 read=1
                          ->  Seq Scan on sources  (cost=0.00..1.20 rows=20 width=16) (actual time=0.008..0.009 rows=20.00 loops=3)
                                Buffers: shared hit=2 read=1
Planning:
  Buffers: shared hit=56 read=2 written=2
Planning Time: 0.171 ms
Execution Time: 95.655 ms
```

### events list, deep page (cursor)

```text
Limit  (cost=25336.16..25342.10 rows=51 width=24) (actual time=28.975..29.047 rows=0.00 loops=1)
  Buffers: shared hit=409 read=9934 written=90
  InitPlan 1
    ->  Limit  (cost=0.00..0.06 rows=1 width=16) (actual time=0.002..0.003 rows=1.00 loops=1)
          Buffers: shared hit=1
          ->  Seq Scan on sources  (cost=0.00..1.20 rows=20 width=16) (actual time=0.002..0.002 rows=1.00 loops=1)
                Buffers: shared hit=1
  ->  Gather Merge  (cost=25336.10..64304.51 rows=334589 width=24) (actual time=28.974..29.045 rows=0.00 loops=1)
        Workers Planned: 2
        Workers Launched: 2
        Buffers: shared hit=409 read=9934 written=90
        ->  Sort  (cost=24336.08..24684.61 rows=139412 width=24) (actual time=26.276..26.276 rows=0.00 loops=3)
              Sort Key: events.received_at DESC, events.id DESC
              Sort Method: quicksort  Memory: 25kB
              Buffers: shared hit=408 read=9934 written=90
              Worker 0:  Sort Method: quicksort  Memory: 25kB
              Worker 1:  Sort Method: quicksort  Memory: 25kB
              ->  Parallel Seq Scan on events  (cost=0.00..19685.00 rows=139412 width=24) (actual time=26.265..26.266 rows=0.00 loops=3)
                    Filter: ((source_id = (InitPlan 1).col1) AND (ROW(received_at, id) < ROW((now() - '20 days'::interval), 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
                    Rows Removed by Filter: 333333
                    Buffers: shared hit=376 read=9934 written=90
Planning:
  Buffers: shared hit=1
Planning Time: 0.067 ms
Execution Time: 29.063 ms
```

### deliveries of one endpoint (cursor)

```text
Limit  (cost=36039.78..36045.72 rows=51 width=24) (actual time=41.351..41.791 rows=0.00 loops=1)
  Buffers: shared hit=7620 read=8807 written=241
  InitPlan 1
    ->  Limit  (cost=0.00..0.06 rows=1 width=16) (actual time=0.036..0.037 rows=1.00 loops=1)
          Buffers: shared read=1 written=1
          ->  Seq Scan on endpoints  (cost=0.00..1.20 rows=20 width=16) (actual time=0.036..0.036 rows=1.00 loops=1)
                Buffers: shared read=1 written=1
  ->  Gather Merge  (cost=36039.72..113712.85 rows=666914 width=24) (actual time=41.350..41.789 rows=0.00 loops=1)
        Workers Planned: 2
        Workers Launched: 2
        Buffers: shared hit=7620 read=8807 written=241
        ->  Sort  (cost=35039.70..35734.40 rows=277881 width=24) (actual time=37.865..37.866 rows=0.00 loops=3)
              Sort Key: deliveries.created_at DESC, deliveries.id DESC
              Sort Method: quicksort  Memory: 25kB
              Buffers: shared hit=7620 read=8806 written=240
              Worker 0:  Sort Method: quicksort  Memory: 25kB
              Worker 1:  Sort Method: quicksort  Memory: 25kB
              ->  Parallel Seq Scan on deliveries  (cost=0.00..25769.00 rows=277881 width=24) (actual time=37.854..37.854 rows=0.00 loops=3)
                    Filter: ((endpoint_id = (InitPlan 1).col1) AND (ROW(created_at, id) < ROW((now() - '10 days'::interval), 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
                    Rows Removed by Filter: 333333
                    Buffers: shared hit=7588 read=8806 written=240
Planning:
  Buffers: shared hit=16 read=1 written=1
Planning Time: 0.107 ms
Execution Time: 41.803 ms
```

### attempts of one delivery

```text
Index Only Scan using delivery_attempts_number_uq on delivery_attempts  (cost=0.42..8.44 rows=1 width=4) (actual time=0.035..0.036 rows=1.00 loops=1)
  Index Cond: (delivery_id = '01a21880-f607-7059-9aad-45b64b4f35f1'::uuid)
  Heap Fetches: 1
  Index Searches: 1
  Buffers: shared read=4 written=3
Planning:
  Buffers: shared hit=10
Planning Time: 0.067 ms
Execution Time: 0.041 ms
```

### outbox: unpublished batch

```text
Limit  (cost=0.14..9.16 rows=100 width=24) (actual time=0.004..0.090 rows=100.00 loops=1)
  Buffers: shared hit=101
  ->  Index Scan using outbox_unpublished_idx on outbox_messages  (cost=0.14..15.74 rows=173 width=24) (actual time=0.004..0.085 rows=100.00 loops=1)
        Index Searches: 1
        Buffers: shared hit=101
Planning:
  Buffers: shared hit=27
Planning Time: 0.073 ms
Execution Time: 0.097 ms
```

## After: migration 0003

### sweeper: due or lease-expired deliveries

```text
Limit  (cost=12.31..12.31 rows=1 width=24) (actual time=0.006..0.007 rows=0.00 loops=1)
  Buffers: shared hit=2
  ->  Sort  (cost=12.31..12.31 rows=1 width=24) (actual time=0.006..0.007 rows=0.00 loops=1)
        Sort Key: next_attempt_at
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=2
        ->  Bitmap Heap Scan on deliveries  (cost=8.27..12.30 rows=1 width=24) (actual time=0.004..0.004 rows=0.00 loops=1)
              Recheck Cond: (((next_attempt_at <= now()) AND (status = 'pending'::text)) OR ((locked_until < now()) AND (status = 'processing'::text)))
              Filter: (((status = 'pending'::text) AND (next_attempt_at <= now())) OR ((status = 'processing'::text) AND (locked_until < now())))
              Buffers: shared hit=2
              ->  BitmapOr  (cost=8.27..8.27 rows=1 width=0) (actual time=0.002..0.002 rows=0.00 loops=1)
                    Buffers: shared hit=2
                    ->  Bitmap Index Scan on deliveries_due_idx  (cost=0.00..4.14 rows=1 width=0) (actual time=0.001..0.001 rows=0.00 loops=1)
                          Index Cond: (next_attempt_at <= now())
                          Index Searches: 1
                          Buffers: shared hit=1
                    ->  Bitmap Index Scan on deliveries_lease_idx  (cost=0.00..4.14 rows=1 width=0) (actual time=0.000..0.000 rows=0.00 loops=1)
                          Index Cond: (locked_until < now())
                          Index Searches: 1
                          Buffers: shared hit=1
Planning:
  Buffers: shared hit=18
Planning Time: 0.087 ms
Execution Time: 0.016 ms
```

### events list, page 1 (newest first)

```text
Limit  (cost=0.57..5.69 rows=51 width=24) (actual time=0.025..0.186 rows=51.00 loops=1)
  Buffers: shared hit=7 read=49
  ->  Nested Loop  (cost=0.57..100350.10 rows=1000000 width=24) (actual time=0.025..0.182 rows=51.00 loops=1)
        Buffers: shared hit=7 read=49
        ->  Index Scan using events_received_idx on events  (cost=0.42..76028.37 rows=1000000 width=40) (actual time=0.015..0.160 rows=51.00 loops=1)
              Index Searches: 1
              Buffers: shared hit=6 read=48
        ->  Memoize  (cost=0.15..0.17 rows=1 width=16) (actual time=0.000..0.000 rows=1.00 loops=51)
              Cache Key: events.source_id
              Cache Mode: logical
              Hits: 50  Misses: 1  Evictions: 0  Overflows: 0  Memory Usage: 1kB
              Buffers: shared hit=1 read=1
              ->  Index Only Scan using sources_pkey on sources  (cost=0.14..0.16 rows=1 width=16) (actual time=0.006..0.006 rows=1.00 loops=1)
                    Index Cond: (id = events.source_id)
                    Heap Fetches: 1
                    Index Searches: 1
                    Buffers: shared hit=1 read=1
Planning:
  Buffers: shared hit=27 read=2
Planning Time: 0.191 ms
Execution Time: 0.199 ms
```

### events list, deep page (cursor)

```text
Limit  (cost=0.49..6.03 rows=51 width=24) (actual time=0.032..0.032 rows=0.00 loops=1)
  Buffers: shared hit=1 read=3
  InitPlan 1
    ->  Limit  (cost=0.00..0.06 rows=1 width=16) (actual time=0.006..0.006 rows=1.00 loops=1)
          Buffers: shared hit=1
          ->  Seq Scan on sources  (cost=0.00..1.20 rows=20 width=16) (actual time=0.005..0.005 rows=1.00 loops=1)
                Buffers: shared hit=1
  ->  Index Only Scan using events_source_received_idx on events  (cost=0.43..36251.92 rows=333615 width=24) (actual time=0.031..0.031 rows=0.00 loops=1)
        Index Cond: ((source_id = (InitPlan 1).col1) AND (ROW(received_at, id) < ROW((now() - '20 days'::interval), 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
        Heap Fetches: 0
        Index Searches: 1
        Buffers: shared hit=1 read=3
Planning:
  Buffers: shared hit=1
Planning Time: 0.115 ms
Execution Time: 0.047 ms
```

### deliveries of one endpoint (cursor)

```text
Limit  (cost=0.49..5.64 rows=51 width=24) (actual time=0.026..0.027 rows=0.00 loops=1)
  Buffers: shared hit=1 read=3 written=3
  InitPlan 1
    ->  Limit  (cost=0.00..0.06 rows=1 width=16) (actual time=0.003..0.003 rows=1.00 loops=1)
          Buffers: shared hit=1
          ->  Seq Scan on endpoints  (cost=0.00..1.20 rows=20 width=16) (actual time=0.003..0.003 rows=1.00 loops=1)
                Buffers: shared hit=1
  ->  Index Only Scan using deliveries_endpoint_created_idx on deliveries  (cost=0.43..67443.63 rows=668263 width=24) (actual time=0.026..0.026 rows=0.00 loops=1)
        Index Cond: ((endpoint_id = (InitPlan 1).col1) AND (ROW(created_at, id) < ROW((now() - '10 days'::interval), 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
        Heap Fetches: 0
        Index Searches: 1
        Buffers: shared hit=1 read=3 written=3
Planning:
  Buffers: shared hit=15
Planning Time: 0.101 ms
Execution Time: 0.034 ms
```

### attempts of one delivery

```text
Index Only Scan using delivery_attempts_number_uq on delivery_attempts  (cost=0.42..8.44 rows=1 width=4) (actual time=0.027..0.028 rows=1.00 loops=1)
  Index Cond: (delivery_id = '01a21880-f6c9-7719-babe-396b8b2529b4'::uuid)
  Heap Fetches: 1
  Index Searches: 1
  Buffers: shared hit=1 read=3 written=3
Planning:
  Buffers: shared hit=10
Planning Time: 0.047 ms
Execution Time: 0.033 ms
```

### outbox: unpublished batch

```text
Limit  (cost=0.14..8.22 rows=100 width=24) (actual time=0.004..0.071 rows=100.00 loops=1)
  Buffers: shared hit=101
  ->  Index Scan using outbox_unpublished_idx on outbox_messages  (cost=0.14..17.34 rows=213 width=24) (actual time=0.004..0.067 rows=100.00 loops=1)
        Index Searches: 1
        Buffers: shared hit=101
Planning:
  Buffers: shared hit=16
Planning Time: 0.077 ms
Execution Time: 0.078 ms
```

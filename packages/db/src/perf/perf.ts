import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { migrate } from '../migrate';

/**
 * Phase 7: 1M-row query plans, before and after the candidate indexes (rules §3.15).
 * Run: pnpm --filter @webhook-lab/db perf > docs/perf/phase-7.md
 */
const ROWS = 1_000_000;

const NEW_INDEXES = [
  'deliveries_due_idx',
  'deliveries_lease_idx',
  'deliveries_endpoint_created_idx',
  'events_source_received_idx',
  'events_received_idx',
];
const INDEX_MIGRATION = `${import.meta.dirname}/../../migrations/0003_perf_indexes.sql`;

const QUERIES: Record<string, string> = {
  'sweeper: due or lease-expired deliveries': `SELECT id FROM deliveries
     WHERE (status = 'pending' AND next_attempt_at <= now()) OR (status = 'processing' AND locked_until < now())
     ORDER BY next_attempt_at NULLS LAST LIMIT 100`,
  'events list, page 1 (newest first)': `SELECT id FROM events
     WHERE source_id IN (SELECT id FROM sources) ORDER BY received_at DESC, id DESC LIMIT 51`,
  'events list, deep page (cursor)': `SELECT id FROM events
     WHERE source_id = (SELECT id FROM sources LIMIT 1) AND (received_at, id) < (now() - interval '20 days', 'ffffffff-ffff-ffff-ffff-ffffffffffff')
     ORDER BY received_at DESC, id DESC LIMIT 51`,
  'deliveries of one endpoint (cursor)': `SELECT id FROM deliveries
     WHERE endpoint_id = (SELECT id FROM endpoints LIMIT 1) AND (created_at, id) < (now() - interval '10 days', 'ffffffff-ffff-ffff-ffff-ffffffffffff')
     ORDER BY created_at DESC, id DESC LIMIT 51`,
  'attempts of one delivery': `SELECT attempt_number FROM delivery_attempts
     WHERE delivery_id = $DELIVERY_ID ORDER BY attempt_number`,
  'outbox: unpublished batch': `SELECT id FROM outbox_messages WHERE published_at IS NULL ORDER BY created_at LIMIT 100`,
};

async function plan(c: pg.Client, sql: string): Promise<string> {
  const sample = await c.query<{ id: string }>(`SELECT id FROM deliveries OFFSET 500000 LIMIT 1`);
  const res = await c.query<Record<string, string>>(
    `EXPLAIN (ANALYZE, BUFFERS) ${sql.replace('$DELIVERY_ID', `'${sample.rows[0]?.id ?? ''}'`)}`,
  );
  return res.rows.map((r) => Object.values(r)[0]).join('\n');
}

async function report(c: pg.Client, title: string): Promise<void> {
  process.stdout.write(`\n## ${title}\n`);
  for (const [name, sql] of Object.entries(QUERIES)) {
    process.stdout.write(`\n### ${name}\n\n\`\`\`text\n${await plan(c, sql)}\n\`\`\`\n`);
  }
}

const container = await new PostgreSqlContainer('postgres:18').start();
try {
  await migrate(container.getConnectionUri());
  const c = new pg.Client({ connectionString: container.getConnectionUri() });
  await c.connect();
  await c.query(`INSERT INTO users (email) VALUES ('perf@example.com')`);
  await c.query(
    `INSERT INTO sources (user_id, name, ingest_key) SELECT id, 's' || g, 'k' || g FROM users, generate_series(1, 20) g`,
  );
  await c.query(
    `INSERT INTO endpoints (user_id, name, target_url, signing_secret_encrypted) SELECT id, 'e' || g, 'https://example.com/' || g, 'v1:x' FROM users, generate_series(1, 20) g`,
  );
  await c.query(
    `INSERT INTO events (source_id, raw_body, received_at)
     SELECT (SELECT id FROM sources ORDER BY random() LIMIT 1), '\\x7b7d', now() - (random() * interval '30 days')
     FROM generate_series(1, 20) s, generate_series(1, $1 / 20) t`,
    [ROWS],
  );
  // 95% succeeded, the rest spread over pending (due and future), processing, failed.
  await c.query(
    `INSERT INTO deliveries (event_id, endpoint_id, status, attempt_count, attempt_limit, next_attempt_at, locked_until, created_at)
     SELECT e.id, (SELECT id FROM endpoints ORDER BY random() LIMIT 1),
            s.status, 1, 8,
            CASE s.status WHEN 'pending' THEN now() + (random() * interval '1 hour') - interval '5 minutes' END,
            CASE s.status WHEN 'processing' THEN now() - (random() * interval '2 minutes') + interval '1 minute' END,
            e.received_at
       FROM events e,
            LATERAL (SELECT CASE WHEN random() < 0.95 THEN 'succeeded' WHEN random() < 0.5 THEN 'pending' WHEN random() < 0.5 THEN 'failed' ELSE 'processing' END AS status) s
      ON CONFLICT DO NOTHING`,
  );
  await c.query(
    `INSERT INTO delivery_attempts (delivery_id, attempt_number, trigger, request_started_at, response_status)
     SELECT id, 1, 'initial', created_at, 200 FROM deliveries`,
  );
  await c.query(`INSERT INTO outbox_messages (message_type, payload, published_at)
     SELECT 'enqueue_delivery', '{}', CASE WHEN g % 1000 = 0 THEN NULL ELSE now() END FROM generate_series(1, 200000) g`);
  // Measure "before" without this migration's indexes, then re-apply the migration itself.
  for (const name of NEW_INDEXES) await c.query(`DROP INDEX ${name}`);
  await c.query('CREATE INDEX deliveries_endpoint_idx ON deliveries (endpoint_id)');
  await c.query('ANALYZE');

  const counts = await c.query<{ t: string; n: string }>(
    `SELECT 'events' t, count(*) n FROM events UNION ALL SELECT 'deliveries', count(*) FROM deliveries UNION ALL SELECT 'delivery_attempts', count(*) FROM delivery_attempts`,
  );
  process.stdout.write(
    `# Phase 7 query plans\n\nPostgreSQL 18, ${counts.rows.map((r) => `${r.t}=${r.n}`).join(', ')}.\n`,
  );
  await report(c, 'Before: constraint and FK indexes only');
  await c.query('DROP INDEX deliveries_endpoint_idx');
  for (const stmt of readFileSync(INDEX_MIGRATION, 'utf8').split('--> statement-breakpoint')) {
    if (!stmt.includes('deliveries_endpoint_idx')) await c.query(stmt);
  }
  await c.query('ANALYZE');
  await report(c, 'After: migration 0003');
  await c.end();
} finally {
  await container.stop();
}

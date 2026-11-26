import { generateApiKey, loadConfig, signWebhook } from '../../packages/core/src/index';
import { createUserWithApiKey } from '../../packages/db/src/index';
import pg from 'pg';
import { z } from 'zod';

/**
 * Emulates webhook traffic against a running local stack:
 *   pnpm traffic [--rate 2] [--seconds 60] [--receiver http://localhost:4000]
 * It mints its own API key, creates demo sources and endpoints through the real API, then sends
 * events at `rate` per second. Run `pnpm receiver` (or `pnpm dev`) so endpoints have something to hit.
 */
const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};
const RATE = Number(arg('rate', '2'));
const SECONDS = Number(arg('seconds', '60'));
const RECEIVER = arg('receiver', 'http://localhost:4000');
const API = arg('api', 'http://localhost:3000');

const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.DATABASE_URL });
const minted = generateApiKey(config.API_KEY_HASH_SECRET);
await createUserWithApiKey(pool, {
  email: 'demo@example.com',
  keyName: 'traffic',
  prefix: minted.prefix,
  keyHash: minted.hash,
});
await pool.end();

const idOnly = z.object({ id: z.string() });
const sourceSchema = idOnly.extend({ ingestKey: z.string(), verifySecret: z.string().optional() });
const listOf = <T extends z.ZodType>(t: T) => z.object({ items: z.array(t) });

async function api<S extends z.ZodType>(
  schema: S,
  method: string,
  path: string,
  body?: unknown,
): Promise<z.infer<S>> {
  const res = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${minted.key}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`${method} ${path} -> ${String(res.status)} ${await res.text()}`);
  return schema.parse(await res.json());
}

// Sources: one plain, one signed (to show duplicates being deduplicated).
const named = z.object({ id: z.string(), name: z.string(), ingestKey: z.string().optional() });
const existingSources = (await api(listOf(named), 'GET', '/sources?limit=200')).items;
const plain = existingSources.find((s) => s.name === 'traffic: shop')
  ? await api(
      sourceSchema,
      'GET',
      `/sources/${existingSources.find((s) => s.name === 'traffic: shop')?.id ?? ''}`,
    )
  : await api(sourceSchema, 'POST', '/sources', { name: 'traffic: shop' });
let signedSecret: string | undefined;
let signed = existingSources.find((s) => s.name === 'traffic: billing (signed)');
if (!signed) {
  const created = await api(sourceSchema, 'POST', '/sources', {
    name: 'traffic: billing (signed)',
    signed: true,
  });
  signedSecret = created.verifySecret;
  signed = { id: created.id, name: 'x', ingestKey: created.ingestKey };
}
if (signedSecret === undefined) {
  // The secret is shown only once, so an existing signed source gets a fresh one.
  const rotated = await api(
    sourceSchema.extend({ verifySecret: z.string() }),
    'POST',
    `/sources/${signed.id}/rotate-secret`,
  );
  signedSecret = rotated.verifySecret;
}
const signedKey =
  signed.ingestKey ?? (await api(sourceSchema, 'GET', `/sources/${signed.id}`)).ingestKey;

// Endpoints with different behaviours, subscribed with event-type filters.
const plan = [
  { name: 'traffic: reliable', path: '/ok', filter: null },
  { name: 'traffic: flaky', path: '/flaky', filter: 'order.created' },
  { name: 'traffic: broken', path: '/broken', filter: 'payment.failed' },
  { name: 'traffic: rejecting', path: '/reject', filter: 'user.deleted' },
  { name: 'traffic: slow', path: '/slow', filter: 'order.paid' },
] as const;
const existingEndpoints = (await api(listOf(named), 'GET', '/endpoints?limit=200')).items;
for (const p of plan) {
  const found = existingEndpoints.find((e) => e.name === p.name);
  const id =
    found?.id ??
    (await api(idOnly, 'POST', '/endpoints', { name: p.name, targetUrl: `${RECEIVER}${p.path}` }))
      .id;
  for (const s of [plain.id, signed.id]) {
    await api(z.unknown(), 'PUT', `/sources/${s}/subscriptions/${id}`, {
      eventTypeFilter: p.filter,
    });
  }
}

const TYPES = [
  'order.created',
  'order.created',
  'order.paid',
  'payment.failed',
  'user.signup',
  'user.deleted',
] as const;
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)] as T;
const counts: Record<string, number> = {};
const bump = (k: string): void => {
  counts[k] = (counts[k] ?? 0) + 1;
};

async function sendOne(n: number): Promise<void> {
  const type = pick(TYPES);
  const body = JSON.stringify({
    type,
    id: `evt_${String(n)}`,
    amount: Math.round(Math.random() * 20000) / 100,
    customer: `cus_${String(1000 + (n % 37))}`,
  });
  const useSigned = signedSecret !== undefined && n % 5 === 0;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (useSigned && signedSecret) {
    const id = `msg_${String(n)}`;
    const ts = Math.floor(Date.now() / 1000);
    headers['webhook-id'] = id;
    headers['webhook-timestamp'] = String(ts);
    headers['webhook-signature'] = signWebhook(signedSecret, id, ts, Buffer.from(body));
  }
  const res = await fetch(`${API}/api/v1/ingest/${useSigned ? signedKey : plain.ingestKey}`, {
    method: 'POST',
    headers,
    body,
  });
  bump(String(res.status));
  if (useSigned) {
    // The same signed request again (a sender retry): the second is acknowledged as a duplicate.
    const again = await fetch(`${API}/api/v1/ingest/${signedKey}`, {
      method: 'POST',
      headers,
      body,
    });
    bump(`${String(again.status)}${again.status === 200 ? ' (duplicate)' : ''}`);
  }
}

process.stdout.write(
  `sending ~${String(RATE)} events/s for ${String(SECONDS)}s to ${API} (receiver ${RECEIVER})\n`,
);
const total = RATE * SECONDS;
for (let n = 1; n <= total; n++) {
  await sendOne(n);
  if (n % 20 === 0)
    process.stdout.write(`  sent ${String(n)}/${String(total)} ${JSON.stringify(counts)}\n`);
  await new Promise((r) => setTimeout(r, 1000 / RATE));
}
process.stdout.write(
  `done ${JSON.stringify(counts)}. Open the dashboard and watch deliveries settle (retries take a while).\n`,
);

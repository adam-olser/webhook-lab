import {
  encryptSecret,
  generateApiKey,
  generateIngestKey,
  generateWebhookSecret,
  loadConfig,
} from '@webhook-lab/core';
import {
  createEndpoint,
  createSource,
  createUserWithApiKey,
  listSources,
  putSubscription,
} from '@webhook-lab/db';
import pg from 'pg';

/** Local demo data: `pnpm seed [receiver-url]`. Safe to re-run; each run prints a fresh API key. */
const receiver = process.argv[2] ?? 'http://localhost:4000/hook';
const config = loadConfig();
const encryptionKey = Buffer.from(config.ENCRYPTION_KEY, 'base64');
const pool = new pg.Pool({ connectionString: config.DATABASE_URL });

const key = generateApiKey(config.API_KEY_HASH_SECRET);
const userId = await createUserWithApiKey(pool, {
  email: 'demo@example.com',
  keyName: 'seed',
  prefix: key.prefix,
  keyHash: key.hash,
});

let ingestKey: string;
const existing = await listSources(pool, userId, 1);
const first = existing.items[0];
if (first) {
  ingestKey = first.ingestKey;
} else {
  const source = await createSource(pool, {
    userId,
    name: 'demo source',
    ingestKey: generateIngestKey(),
    verifySecretEncrypted: null,
  });
  const endpoint = await createEndpoint(pool, {
    userId,
    name: 'local receiver',
    targetUrl: receiver,
    signingSecretEncrypted: encryptSecret(generateWebhookSecret(), encryptionKey),
  });
  await putSubscription(pool, userId, source.id, endpoint.id, null);
  ingestKey = source.ingestKey;
}
await pool.end();

process.stdout.write(`
API key (shown once): ${key.key}
Ingest URL:           http://localhost:3000/api/v1/ingest/${ingestKey}

Send a test event:
  curl -XPOST http://localhost:3000/api/v1/ingest/${ingestKey} -H 'content-type: application/json' -d '{"type":"demo.created","n":1}'
`);

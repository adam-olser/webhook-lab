import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { z } from 'zod';

/**
 * Black-box smoke test against the compose stack (also the post-deploy smoke shape):
 *   docker compose --profile app up --build -d && pnpm exec tsx tests/e2e/smoke.ts
 */
const API = process.env.API_URL ?? 'http://localhost:3000';
const RECEIVER_PORT = 4010;
// How containers reach this process: host.docker.internal on Docker Desktop and Rancher, 172.17.0.1 on Linux.
const RECEIVER_HOST = process.env.RECEIVER_HOST ?? 'host.docker.internal';

const key = /whk_\S+/.exec(
  execFileSync(
    'docker',
    [
      'compose',
      '--profile',
      'app',
      'run',
      '--rm',
      '--no-deps',
      '-T',
      'api',
      'sh',
      '-c',
      // A fresh database has no user yet, so the smoke test asks for one to be created.
      './node_modules/.bin/tsx src/scripts/create-api-key.ts smoke@example.com --new-user',
    ],
    { encoding: 'utf8' },
  ),
)?.[0];
if (!key) throw new Error('could not create an api key');

const hits: Record<string, string | string[] | undefined>[] = [];
const receiver = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    hits.push(req.headers);
    res.writeHead(hits.length === 1 ? 503 : 200).end('ok'); // first attempt fails: exercises a retry path
  });
}).listen(RECEIVER_PORT);

const api = async <S extends z.ZodType>(
  schema: S,
  method: string,
  path: string,
  body?: unknown,
): Promise<z.infer<S>> => {
  const res = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return schema.parse(await res.json());
};

const idOnly = z.object({ id: z.string() });
const source = await api(idOnly.extend({ ingestKey: z.string() }), 'POST', '/sources', {
  name: 'smoke',
});
const endpoint = await api(idOnly, 'POST', '/endpoints', {
  name: 'smoke',
  targetUrl: `http://${RECEIVER_HOST}:${String(RECEIVER_PORT)}/hook`,
});
await api(z.unknown(), 'PUT', `/sources/${source.id}/subscriptions/${endpoint.id}`, {});
const ingest = await fetch(`${API}/api/v1/ingest/${source.ingestKey}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ type: 'smoke.test' }),
});
if (ingest.status !== 202) throw new Error(`ingest answered ${String(ingest.status)}`);

// The first 503 schedules a retry about 30 s out (BullMQ delayed job), so allow time for it.
const deadline = Date.now() + 90_000;
let status = '';
while (Date.now() < deadline) {
  const list = await api(
    z.object({ items: z.array(z.object({ status: z.string() })) }),
    'GET',
    '/deliveries',
  );
  status = list.items[0]?.status ?? '';
  if (status === 'succeeded') break;
  await new Promise((r) => setTimeout(r, 1000));
}
receiver.close();
if (status !== 'succeeded')
  throw new Error(`delivery ended as "${status}" after ${String(hits.length)} request(s)`);
process.stdout.write(
  `smoke ok: ${String(hits.length)} requests, webhook-id ${String(hits[0]?.['webhook-id'])}\n`,
);

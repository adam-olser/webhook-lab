import { createServer } from 'node:http';

/**
 * A local webhook receiver for demos: `pnpm receiver [port]` (default 4000).
 * Each path behaves differently so the dashboard has something to show:
 *   /ok      always 200            /flaky   35% 503, otherwise 200
 *   /broken  always 500 (retries)  /reject  always 400 (permanent failure)
 *   /slow    200 after 2.5 s       /gone    410 (deactivates the endpoint)
 *   /hook    200 (the seed endpoint)
 */
const port = Number(process.argv[2] ?? 4000);

function answer(path: string): { status: number; delayMs: number } {
  switch (path) {
    case '/flaky':
      return { status: Math.random() < 0.35 ? 503 : 200, delayMs: 0 };
    case '/broken':
      return { status: 500, delayMs: 0 };
    case '/reject':
      return { status: 400, delayMs: 0 };
    case '/gone':
      return { status: 410, delayMs: 0 };
    case '/slow':
      return { status: 200, delayMs: 2500 };
    default:
      return { status: 200, delayMs: 0 };
  }
}

createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    const { status, delayMs } = answer(req.url ?? '/');
    setTimeout(() => {
      process.stdout.write(
        `${new Date().toISOString().slice(11, 19)} ${req.url ?? ''} -> ${String(status)} ` +
          `id=${String(req.headers['webhook-id']).slice(0, 8)} ${Buffer.concat(chunks).toString().slice(0, 80)}\n`,
      );
      res.writeHead(status).end(status < 300 ? 'ok' : 'nope');
    }, delayMs);
  });
}).listen(port, () => {
  process.stdout.write(
    `receiver listening on :${String(port)} (paths: /ok /flaky /broken /reject /slow /gone /hook)\n`,
  );
});

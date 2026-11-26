import { createServer } from 'node:http';

/** A tiny local webhook receiver for demos: `pnpm receiver [port] [status]` (default 4000, 200). */
const port = Number(process.argv[2] ?? 4000);
const status = Number(process.argv[3] ?? 200);

createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    const h = req.headers;
    process.stdout.write(
      `${new Date().toISOString()} ${req.method ?? ''} ${req.url ?? ''} -> ${String(status)}\n` +
        `  webhook-id=${String(h['webhook-id'])} signature=${String(h['webhook-signature']).slice(0, 24)}...\n` +
        `  ${Buffer.concat(chunks).toString().slice(0, 200)}\n`,
    );
    res.writeHead(status).end('ok');
  });
}).listen(port, () => {
  process.stdout.write(`receiver listening on :${String(port)}, answering ${String(status)}\n`);
});

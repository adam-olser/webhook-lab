#!/usr/bin/env node
import { run } from './cli.js';

const code = await run(process.argv.slice(2), {
  out: (line) => {
    process.stdout.write(`${line}\n`);
  },
  err: (line) => {
    process.stderr.write(`${line}\n`);
  },
  readStdin: async () => {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(Buffer.from(String(chunk)));
    return Buffer.concat(chunks).toString('utf8');
  },
  env: process.env,
});
process.exitCode = code;

import { describe, expect, it } from 'vitest';
import { createSafeLookup, SSRF_ERROR_CODE, type Resolved } from './safe-lookup';

const run = (resolved: Resolved[], options: { all?: boolean }) =>
  new Promise<{ err: NodeJS.ErrnoException | null; result: unknown }>((resolve) => {
    createSafeLookup(() => Promise.resolve(resolved))(
      'h.example',
      options,
      (err, address, family) => {
        resolve({ err, result: options.all === true ? address : [address, family] });
      },
    );
  });

const pub: Resolved = { address: '8.8.8.8', family: 4 };
const loop: Resolved = { address: '127.0.0.1', family: 4 };

describe('safe lookup', () => {
  it('returns the single-address form for a public host', async () => {
    expect(await run([pub], {})).toEqual({ err: null, result: ['8.8.8.8', 4] });
  });
  it('returns the array form when all: true (happy eyeballs)', async () => {
    expect(await run([pub], { all: true })).toEqual({ err: null, result: [pub] });
  });
  it.each([{}, { all: true }])('blocks a host resolving to loopback (%j)', async (options) => {
    const { err } = await run([loop], options);
    expect(err?.code).toBe(SSRF_ERROR_CODE);
  });
  it('blocks when any resolved address is private (DNS rebinding mix)', async () => {
    const { err } = await run([pub, loop], { all: true });
    expect(err?.code).toBe(SSRF_ERROR_CODE);
  });
  it('blocks an IPv4-mapped IPv6 answer', async () => {
    const { err } = await run([{ address: '::ffff:7f00:1', family: 6 }], {});
    expect(err?.code).toBe(SSRF_ERROR_CODE);
  });
});

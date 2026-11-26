import { lookup as dnsLookup } from 'node:dns/promises';
import { isBlockedIp } from '@webhook-lab/core';

export const SSRF_ERROR_CODE = 'ESSRF';
export interface Resolved {
  readonly address: string;
  readonly family: 4 | 6;
}
type Resolver = (host: string) => Promise<Resolved[]>;

const resolveAll: Resolver = async (host) => {
  const rows = await dnsLookup(host, { all: true });
  return rows.map((r) => ({ address: r.address, family: r.family === 6 ? 6 : 4 }));
};

type Callback = (
  err: NodeJS.ErrnoException | null,
  address: string | Resolved[],
  family?: number,
) => void;

/**
 * `connect.lookup` for undici: resolves, refuses if any answer is blocked, and honours both the
 * single-address and `all: true` callback forms (SSRF layer 2).
 */
export function createSafeLookup(resolve: Resolver = resolveAll) {
  return (host: string, options: { all?: boolean | undefined }, cb: Callback): void => {
    resolve(host).then(
      (rows) => {
        const first = rows[0];
        if (!first || rows.some((r) => isBlockedIp(r.address))) {
          const err: NodeJS.ErrnoException = new Error(`blocked destination for ${host}`);
          err.code = SSRF_ERROR_CODE;
          cb(err, '');
          return;
        }
        if (options.all === true) cb(null, [...rows]);
        else cb(null, first.address, first.family);
      },
      (e: unknown) => {
        cb(e instanceof Error ? e : new Error(String(e)), '');
      },
    );
  };
}

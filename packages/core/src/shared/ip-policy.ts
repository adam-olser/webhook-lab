import { BlockList, isIP } from 'node:net';

const v4: readonly [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];
const v6: readonly [string, number][] = [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
];

const list = new BlockList();
for (const [net, prefix] of v4) list.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of v6) list.addSubnet(net, prefix, 'ipv6');

/** `::ffff:a.b.c.d` and `::ffff:7f00:1` as dotted IPv4, else undefined. */
function mappedV4(ip: string): string | undefined {
  const m = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/i.exec(ip);
  if (!m) return undefined;
  if (m[1] !== undefined) return m[1];
  const hi = parseInt(m[2] ?? '0', 16);
  const lo = parseInt(m[3] ?? '0', 16);
  return `${String(hi >> 8)}.${String(hi & 255)}.${String(lo >> 8)}.${String(lo & 255)}`;
}

/**
 * True when connecting to this literal address must be refused (loopback, private, link-local,
 * CGNAT, multicast, ULA, IPv4-mapped forms). Hostnames return false: they are resolved first.
 */
export function isBlockedIp(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 0) return false;
  if (kind === 6) {
    const mapped = mappedV4(ip);
    if (mapped !== undefined) return list.check(mapped, 'ipv4');
    return list.check(ip, 'ipv6');
  }
  return list.check(ip, 'ipv4');
}

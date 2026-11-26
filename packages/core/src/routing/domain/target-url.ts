import { isBlockedIp } from '../../shared/ip-policy';

export type TargetUrlResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly reason: 'invalid' | 'scheme' | 'credentials' | 'blocked_ip' };

/** Static checks at create/update (SSRF layer 1). Hostnames are checked again at send time. */
export function parseTargetUrl(input: string, opts: { allowPrivate: boolean }): TargetUrlResult {
  let u: URL;
  try {
    u = new URL(input);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, reason: 'scheme' };
  if (u.username !== '' || u.password !== '') return { ok: false, reason: 'credentials' };
  // WHATWG parsing already normalises decimal/hex/octal IPv4 forms; IPv6 comes bracketed.
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!opts.allowPrivate && isBlockedIp(host)) return { ok: false, reason: 'blocked_ip' };
  return { ok: true, url: u.toString() };
}

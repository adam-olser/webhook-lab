export type SendResult =
  | { readonly kind: 'response'; readonly status: number; readonly retryAfterMs?: number }
  | {
      readonly kind: 'error';
      readonly category: 'dns' | 'connect' | 'tls' | 'timeout' | 'blocked_ssrf';
    };

export type Outcome =
  | { readonly type: 'Success' }
  | { readonly type: 'Retryable'; readonly retryAfterMs?: number }
  | { readonly type: 'Permanent' }
  | { readonly type: 'EndpointGone' }
  | { readonly type: 'Blocked' };

export function classify(r: SendResult): Outcome {
  if (r.kind === 'error') {
    return r.category === 'blocked_ssrf' ? { type: 'Blocked' } : { type: 'Retryable' };
  }
  const s = r.status;
  if (s >= 200 && s < 300) return { type: 'Success' };
  if (s === 410) return { type: 'EndpointGone' };
  if (s === 408 || s === 429 || s >= 500 || (s >= 300 && s < 400)) {
    return r.retryAfterMs === undefined
      ? { type: 'Retryable' }
      : { type: 'Retryable', retryAfterMs: r.retryAfterMs };
  }
  return { type: 'Permanent' };
}

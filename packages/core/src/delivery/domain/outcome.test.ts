import { describe, expect, it } from 'vitest';
import { classify } from './outcome';

const res = (status: number, retryAfterMs?: number) =>
  classify({ kind: 'response', status, ...(retryAfterMs === undefined ? {} : { retryAfterMs }) });

describe('classify', () => {
  it.each([200, 201, 204, 299])('%i is a success', (s) => {
    expect(res(s).type).toBe('Success');
  });
  it.each([408, 429, 500, 502, 503, 504])('%i is retryable', (s) => {
    expect(res(s).type).toBe('Retryable');
  });
  it('treats 3xx as retryable (redirects are never followed)', () => {
    expect(res(301).type).toBe('Retryable');
  });
  it('410 means the endpoint is gone', () => {
    expect(res(410).type).toBe('EndpointGone');
  });
  it.each([400, 401, 403, 404, 422])('%i is permanent', (s) => {
    expect(res(s).type).toBe('Permanent');
  });
  it('carries Retry-After on a retryable response', () => {
    expect(res(429, 5000)).toEqual({ type: 'Retryable', retryAfterMs: 5000 });
  });
  it.each(['dns', 'connect', 'tls', 'timeout'] as const)('%s errors are retryable', (category) => {
    expect(classify({ kind: 'error', category }).type).toBe('Retryable');
  });
  it('an SSRF block is blocked, not retried', () => {
    expect(classify({ kind: 'error', category: 'blocked_ssrf' }).type).toBe('Blocked');
  });
});

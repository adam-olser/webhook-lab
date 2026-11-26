import { isBlockedIp, type SendResult } from '@webhook-lab/core';
import { Agent, request } from 'undici';
import { createSafeLookup, SSRF_ERROR_CODE } from './safe-lookup';

const EXCERPT_BYTES = 4096;

export interface SendRequest {
  readonly url: string;
  readonly body: Buffer;
  readonly contentType: string | undefined;
  readonly headers: Record<string, string>;
  readonly timeoutMs: number;
}

export interface SendReport {
  readonly result: SendResult;
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly durationMs: number;
  readonly responseStatus?: number;
  readonly responseHeaders?: Record<string, string>;
  readonly responseBodyExcerpt?: string;
  readonly errorMessage?: string;
}

/** Port: the worker's only outbound HTTP (rules §3.16). */
export type HttpSender = (req: SendRequest) => Promise<SendReport>;

const KEPT_RESPONSE_HEADERS = ['content-type', 'retry-after', 'server'];

function errorCategory(
  code: string | undefined,
): 'dns' | 'connect' | 'tls' | 'timeout' | 'blocked_ssrf' {
  if (code === SSRF_ERROR_CODE) return 'blocked_ssrf';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'dns';
  if (code?.startsWith('UND_ERR_') === true && code.includes('TIMEOUT')) return 'timeout';
  if (code?.includes('CERT') === true || code?.startsWith('ERR_TLS') === true) return 'tls';
  return 'connect';
}

function retryAfterMs(value: string | undefined, nowMs: number): number | undefined {
  if (value === undefined) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - nowMs);
}

export function createUndiciSender(opts: { allowPrivate: boolean }): HttpSender {
  const dispatcher = opts.allowPrivate
    ? new Agent()
    : new Agent({ connect: { lookup: createSafeLookup() } });
  return async (req) => {
    const startedAt = new Date();
    // IP-literal hosts skip lookup, so check them before connecting (SSRF layer 2).
    const host = new URL(req.url).hostname.replace(/^\[|\]$/g, '');
    if (!opts.allowPrivate && isBlockedIp(host)) {
      return {
        result: { kind: 'error', category: 'blocked_ssrf' },
        startedAt,
        finishedAt: startedAt,
        durationMs: 0,
        errorMessage: 'blocked destination',
      };
    }
    try {
      const res = await request(req.url, {
        dispatcher,
        method: 'POST',
        body: req.body,
        headers: {
          ...(req.contentType ? { 'content-type': req.contentType } : {}),
          ...req.headers,
        },
        headersTimeout: req.timeoutMs,
        bodyTimeout: req.timeoutMs,
        signal: AbortSignal.timeout(req.timeoutMs),
      });
      // Read at most 4 KB, then drop the socket (plan #19).
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of res.body) {
        const buf = Buffer.from(chunk as Uint8Array);
        chunks.push(buf);
        size += buf.length;
        if (size >= EXCERPT_BYTES) {
          res.body.destroy();
          break;
        }
      }
      const finishedAt = new Date();
      const responseHeaders: Record<string, string> = {};
      for (const name of KEPT_RESPONSE_HEADERS) {
        const v = res.headers[name];
        if (typeof v === 'string') responseHeaders[name] = v;
      }
      const after = retryAfterMs(responseHeaders['retry-after'], finishedAt.getTime());
      return {
        result: {
          kind: 'response',
          status: res.statusCode,
          ...(after === undefined ? {} : { retryAfterMs: after }),
        },
        startedAt,
        finishedAt,
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        responseStatus: res.statusCode,
        responseHeaders,
        responseBodyExcerpt: Buffer.concat(chunks).subarray(0, EXCERPT_BYTES).toString('utf8'),
      };
    } catch (e: unknown) {
      const finishedAt = new Date();
      const err = e instanceof Error ? e : new Error(String(e));
      const code =
        (err as { code?: string }).code ??
        (err.name === 'TimeoutError' ? 'UND_ERR_TIMEOUT' : undefined);
      return {
        result: { kind: 'error', category: errorCategory(code) },
        startedAt,
        finishedAt,
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        errorMessage: err.message.slice(0, 500),
      };
    }
  };
}

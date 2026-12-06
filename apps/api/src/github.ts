import { Secret } from '@webhook-lab/core';
import type { ReadableStreamDefaultReader, ReadableStreamReadResult } from 'node:stream/web';
import { z } from 'zod';

// The only two destinations this file may reach. They are constants: nothing from a request,
// a cookie or a query string ever selects a host, a path or a header that picks one (ADR 15,
// the narrow exception to rules 16). This is the only API file allowed to make outbound calls.
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const USER_URL = 'https://api.github.com/user';
const USERS_URL = 'https://api.github.com/users/';
const TIMEOUT_MS = 5_000;
const MAX_BYTES = 64 * 1024;
const USER_AGENT = 'webhook-lab';

export type ExchangeResult = { ok: true; accessToken: Secret } | { ok: false };
/** `createdAt` is when the GitHub account was made (ms since the epoch). */
export type UserResult = { ok: true; id: string; login: string; createdAt: number } | { ok: false };

/** What the login routes need from GitHub. Tests substitute a fake, so CI never calls GitHub. */
export interface GithubPort {
  exchangeCode(v: { code: string; verifier: string; redirectUri: string }): Promise<ExchangeResult>;
  fetchUser(accessToken: Secret): Promise<UserResult>;
}

async function readCapped(res: Response): Promise<string | undefined> {
  const reader: ReadableStreamDefaultReader<Uint8Array> | undefined = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const result: ReadableStreamReadResult<Uint8Array> = await reader.read();
    if (result.done) break;
    total += result.value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(result.value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** One bounded request: no redirects, a hard timeout, a size cap. Any failure is `undefined`. */
async function getJson(url: string, init: RequestInit): Promise<unknown> {
  try {
    const res = await fetch(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return undefined;
    const text = await readCapped(res);
    if (text === undefined) return undefined;
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch {
    return undefined;
  }
}

const tokenReply = z.object({ access_token: z.string().min(1) });
const userReply = z.object({ id: z.number().int().positive(), login: z.string().min(1) });
const ownUserReply = userReply.extend({ created_at: z.iso.datetime() });

export function createGithubClient(d: { clientId: string; clientSecret: Secret }): GithubPort {
  return {
    async exchangeCode({ code, verifier, redirectUri }) {
      const json = await getJson(TOKEN_URL, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'user-agent': USER_AGENT,
        },
        body: JSON.stringify({
          client_id: d.clientId,
          client_secret: d.clientSecret.reveal(),
          code,
          redirect_uri: redirectUri,
          code_verifier: verifier,
        }),
      });
      const parsed = tokenReply.safeParse(json);
      return parsed.success
        ? { ok: true, accessToken: new Secret(parsed.data.access_token) }
        : { ok: false };
    },
    async fetchUser(accessToken) {
      const json = await getJson(USER_URL, {
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${accessToken.reveal()}`,
          'user-agent': USER_AGENT,
          'x-github-api-version': '2022-11-28',
        },
      });
      const parsed = ownUserReply.safeParse(json);
      return parsed.success
        ? {
            ok: true,
            id: String(parsed.data.id),
            login: parsed.data.login,
            createdAt: Date.parse(parsed.data.created_at),
          }
        : { ok: false };
    },
  };
}

// GitHub's own rule for a login: letters, digits and single hyphens, not at either end, 39 at most.
// Checked before anything is requested, so the login cannot change the path it is appended to.
const LOGIN = /^(?!-)(?!.*--)[A-Za-z0-9-]{1,39}(?<!-)$/;

/**
 * The public id of a GitHub login, for the operator tool that links an account. The numeric id is
 * what is stored and trusted; a login can be renamed and reclaimed.
 */
export async function lookupGithubLogin(
  login: string,
): Promise<{ id: string; login: string } | undefined> {
  if (!LOGIN.test(login)) return undefined;
  const json = await getJson(`${USERS_URL}${login}`, {
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': USER_AGENT,
      'x-github-api-version': '2022-11-28',
    },
  });
  const parsed = userReply.safeParse(json);
  return parsed.success ? { id: String(parsed.data.id), login: parsed.data.login } : undefined;
}

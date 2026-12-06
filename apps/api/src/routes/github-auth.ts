import {
  SESSION,
  deviceLabel,
  formatOauthCookie,
  generateOauthState,
  generatePkce,
  generateSessionToken,
  parseOauthCookie,
  safeEqual,
} from '@webhook-lab/core';
import { createSession, findIdentity, signUpIdentity, withTx } from '@webhook-lab/db';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { SESSION_COOKIE } from '../auth';
import type { GithubPort } from '../github';
import type { ApiMetrics } from '../metrics';

const OAUTH_COOKIE = '__Host-oauth';
const COOKIE = { path: '/', httpOnly: true, secure: true, sameSite: 'lax' } as const;
const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const CALLBACK_PATH = '/api/v1/auth/github/callback';
// Fixed targets: a login result never carries a user-supplied address, so there is no open redirect.
const AFTER_LOGIN = '/events';
const DENIED = '/events?login=denied';
const FAILED = '/events?login=failed';

type Result =
  | 'ok'
  | 'signed_up'
  | 'state_mismatch'
  | 'not_allowed'
  | 'too_new'
  | 'full'
  | 'busy'
  | 'github_error';

/** Who may sign up. Closed: only an identity an operator linked can sign in. */
export interface SignupPolicy {
  readonly open: boolean;
  readonly minAgeDays: number;
  readonly maxAccounts: number;
  readonly perAddressPerHour: number;
}
export const CLOSED_SIGNUP: SignupPolicy = {
  open: false,
  minAgeDays: 30,
  maxAccounts: 0,
  perAddressPerHour: 0,
};
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const TOO_NEW = '/events?login=new';
const FULL = '/events?login=full';
const BUSY = '/events?login=busy';

/**
 * Sign in with GitHub: authorization code with PKCE (S256) and a state bound to a short-lived
 * httpOnly cookie. With sign-up closed only an identity an operator has already linked can sign in.
 * With it open, an unknown GitHub account makes an account if it is old enough, there is room, and
 * its address has not made too many today. Every failure answers a bare redirect: no body, no detail.
 */
export function registerGithubAuth(
  app: FastifyInstance,
  d: {
    readonly pool: pg.Pool;
    readonly github: GithubPort;
    readonly clientId: string;
    readonly publicUrl: string;
    readonly metrics: ApiMetrics;
    readonly clock: () => number;
    readonly signup: SignupPolicy;
  },
): void {
  // New accounts per address in the last hour. In memory: one api process, and a restart only
  // forgets, which at worst lets an address make a few more. ponytail: a table if we ever run two.
  const recent = new Map<string, number[]>();
  const busy = (ip: string): boolean => {
    const now = d.clock();
    const kept = (recent.get(ip) ?? []).filter((t) => t > now - HOUR_MS);
    recent.set(ip, kept);
    return kept.length >= d.signup.perAddressPerHour;
  };
  const made = (ip: string): void => {
    recent.set(ip, [...(recent.get(ip) ?? []), d.clock()]);
  };
  const redirectUri = `${new URL(d.publicUrl).origin}${CALLBACK_PATH}`;
  const limit = {
    config: {
      // By address, never by a client-chosen header, as everywhere else.
      rateLimit: { max: 20, timeWindow: '1 minute', keyGenerator: (req: { ip: string }) => req.ip },
    },
  };

  app.get('/api/v1/auth/github/login', limit, (_req, reply) => {
    const state = generateOauthState();
    const { verifier, challenge } = generatePkce();
    void reply.setCookie(OAUTH_COOKIE, formatOauthCookie(state, verifier), {
      ...COOKIE,
      maxAge: 600,
    });
    const to = new URL(AUTHORIZE_URL);
    to.searchParams.set('client_id', d.clientId);
    to.searchParams.set('redirect_uri', redirectUri);
    to.searchParams.set('state', state);
    to.searchParams.set('code_challenge', challenge);
    to.searchParams.set('code_challenge_method', 'S256');
    return reply.redirect(to.toString(), 302);
  });

  app.get<{ Querystring: { code?: string; state?: string } }>(
    CALLBACK_PATH,
    limit,
    async (req, reply) => {
      const end = (result: Result, to: string) => {
        d.metrics.logins.inc({ result });
        // The result only: never the code, the state, a token, or who was trying to sign in.
        req.log.info({ result }, 'dashboard sign-in');
        void reply.clearCookie(OAUTH_COOKIE, COOKIE);
        return reply.redirect(to, 302);
      };

      const cookie = parseOauthCookie(req.cookies[OAUTH_COOKIE] ?? '');
      const { code, state } = req.query;
      if (
        !cookie ||
        typeof code !== 'string' ||
        code === '' ||
        typeof state !== 'string' ||
        !safeEqual(cookie.state, state)
      )
        return end('state_mismatch', DENIED);

      const token = await d.github.exchangeCode({ code, verifier: cookie.verifier, redirectUri });
      if (!token.ok) return end('github_error', FAILED);
      const user = await d.github.fetchUser(token.accessToken);
      if (!user.ok) return end('github_error', FAILED);

      const signup = await withTx(d.pool, async (tx) => {
        const known = await findIdentity(tx, 'github', user.id);
        if (known) return { kind: 'existing', userId: known.userId } as const;
        if (!d.signup.open) return { kind: 'closed' } as const;
        if (user.createdAt > d.clock() - d.signup.minAgeDays * DAY_MS)
          return { kind: 'too_new' } as const;
        if (busy(req.ip)) return { kind: 'busy' } as const;
        return signUpIdentity(tx, {
          provider: 'github',
          subject: user.id,
          label: user.login,
          email: `${user.id}+${user.login}@users.noreply.github.com`,
          maxAccounts: d.signup.maxAccounts,
        });
      });
      if (signup.kind === 'closed') return end('not_allowed', DENIED);
      if (signup.kind === 'too_new') return end('too_new', TOO_NEW);
      if (signup.kind === 'busy') return end('busy', BUSY);
      if (signup.kind === 'full') return end('full', FULL);
      if (signup.kind === 'created') made(req.ip);
      const identity = { userId: signup.userId };

      const session = generateSessionToken();
      const agent = req.headers['user-agent'];
      await createSession(d.pool, {
        userId: identity.userId,
        tokenHash: session.hash,
        deviceLabel: deviceLabel(typeof agent === 'string' ? agent : undefined),
        expiresAt: new Date(d.clock() + SESSION.ABSOLUTE_MS),
      });
      void reply.setCookie(SESSION_COOKIE, session.token, {
        ...COOKIE,
        maxAge: SESSION.MAX_AGE_SECONDS,
      });
      return end(signup.kind === 'created' ? 'signed_up' : 'ok', AFTER_LOGIN);
    },
  );
}

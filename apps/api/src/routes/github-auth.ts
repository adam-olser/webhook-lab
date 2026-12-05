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
import { createSession, findIdentity } from '@webhook-lab/db';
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

type Result = 'ok' | 'state_mismatch' | 'not_allowed' | 'github_error';

/**
 * Sign in with GitHub: authorization code with PKCE (S256) and a state bound to a short-lived
 * httpOnly cookie. Only an identity an operator has already linked to a user can sign in; a login
 * never creates a user or a link. Every failure answers a bare redirect: no body, no detail.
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
  },
): void {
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

      const identity = await findIdentity(d.pool, 'github', user.id);
      if (!identity) return end('not_allowed', DENIED);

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
      return end('ok', AFTER_LOGIN);
    },
  );
}

import { AppError, hashSessionToken } from '@webhook-lab/core';
import {
  findGithubSubject,
  findUserByRef,
  listSessions,
  revokeSession,
  revokeSessionByTokenHash,
} from '@webhook-lab/db';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { SESSION_COOKIE, authInfo, requireSameSite } from '../auth';
import { defineRoute, type Route } from '../route';
import { id } from './common';

export interface LoginOptions {
  readonly github: boolean;
  readonly keyLogin: boolean;
}

/** What the sign-in screen may offer. Public, and says nothing about credentials. */
export function authConfigRoute(login: LoginOptions): Route {
  return defineRoute({
    method: 'GET',
    path: '/auth/config',
    summary: 'Which sign-in methods the dashboard offers',
    response: z.object({ github: z.boolean(), keyLogin: z.boolean() }),
    handler: () => Promise.resolve({ github: login.github, keyLogin: login.keyLogin }),
  });
}

export function sessionRoutes(d: { pool: pg.Pool; clock: () => number }): Route[] {
  return [
    defineRoute({
      method: 'GET',
      path: '/auth/session',
      summary: 'Who is signed in, and whether by session or by key',
      response: z.object({
        user: z.object({ id: z.string(), email: z.string(), avatarUrl: z.string().nullable() }),
        via: z.enum(['session', 'key']),
      }),
      handler: async ({ req, userId }) => {
        const user = await findUserByRef(d.pool, userId);
        if (!user) throw new AppError('UNAUTHORIZED');
        const github = await findGithubSubject(d.pool, userId);
        // GitHub's own picture address for that numeric id: public, no token, and only ever a number.
        const avatarUrl =
          github === undefined || !/^\d+$/.test(github)
            ? null
            : `https://avatars.githubusercontent.com/u/${github}?s=64`;
        return { user: { ...user, avatarUrl }, via: authInfo(req)?.via ?? 'key' };
      },
    }),
    defineRoute({
      method: 'GET',
      path: '/sessions',
      summary: 'Your active browser sessions (never their tokens)',
      response: z.object({
        items: z.array(
          z.object({
            id: z.string(),
            deviceLabel: z.string().nullable(),
            createdAt: z.string(),
            lastSeenAt: z.string(),
            current: z.boolean(),
          }),
        ),
      }),
      handler: async ({ req, userId }) => {
        const current = authInfo(req)?.sessionId;
        const rows = await listSessions(d.pool, userId, new Date(d.clock()));
        return {
          items: rows.map((s) => ({
            id: s.id,
            deviceLabel: s.deviceLabel,
            createdAt: s.createdAt.toISOString(),
            lastSeenAt: s.lastSeenAt.toISOString(),
            current: s.id === current,
          })),
        };
      },
    }),
    defineRoute({
      method: 'DELETE',
      path: '/sessions/:id',
      summary: 'Sign one session out',
      params: id,
      handler: async ({ params, userId }) => {
        if (!(await revokeSession(d.pool, userId, params.id))) throw new AppError('NOT_FOUND');
      },
    }),
  ];
}

/**
 * Sign out: revoke the session and clear the cookie. Not behind the authenticator, because signing
 * out must succeed (and clear a dead cookie) even when the session is already gone. It is still
 * protected against CSRF, so another site cannot sign you out.
 */
export function registerLogout(
  app: FastifyInstance,
  d: { pool: pg.Pool; publicUrl: string | undefined },
): void {
  app.post('/api/v1/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token === undefined || d.publicUrl === undefined) return reply.code(204).send();
    requireSameSite(req, d.publicUrl);
    await revokeSessionByTokenHash(d.pool, hashSessionToken(token));
    void reply.clearCookie(SESSION_COOKIE, {
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
    });
    return reply.code(204).send();
  });
}

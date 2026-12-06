import {
  AppError,
  decryptSecret,
  encryptSecret,
  formatUserCode,
  generateApiKey,
  generateDeviceCode,
  hashSessionToken,
  normalizeUserCode,
  type Config,
} from '@webhook-lab/core';
import {
  collectDeviceCode,
  completeDeviceCode,
  createApiKey,
  createDeviceCode,
  hasRoom,
  lockPendingDeviceCode,
  withTx,
} from '@webhook-lab/db';
import type pg from 'pg';
import { z } from 'zod';
import { defineRoute, type Route } from '../route';

const LIFETIME_MS = 10 * 60_000;
const POLL_SECONDS = 5;
const userCode = z.string().transform((v, ctx) => {
  const code = normalizeUserCode(v);
  if (code === undefined) ctx.addIssue({ code: 'custom', message: 'not a login code' });
  return code ?? '';
});

interface Deps {
  readonly pool: pg.Pool;
  readonly encryptionKey: Buffer;
  readonly pepper: string;
  readonly publicUrl: string;
  readonly config: Pick<Config, 'LIMIT_API_KEYS'>;
  readonly clock: () => number;
}

/**
 * Signing in from the command line without pasting a key (the device flow, RFC 8628). The tool
 * asks for a code, shows it, and polls; the person types it into the dashboard while signed in and
 * approves; the tool then collects a new API key, once. The key is stored encrypted until then.
 */
export function cliLoginRoutes(d: Deps): { open: Route[]; signedIn: Route[] } {
  const open = [
    defineRoute({
      method: 'POST',
      path: '/cli/device',
      summary: 'Start a command-line sign-in: returns a code to show and a secret to poll with',
      body: z.object({ name: z.string().min(1).max(60) }),
      response: z.object({
        deviceCode: z.string(),
        userCode: z.string(),
        verificationUrl: z.string(),
        interval: z.number(),
        expiresIn: z.number(),
      }),
      handler: async ({ body }) => {
        for (let tries = 0; tries < 5; tries++) {
          const c = generateDeviceCode();
          const made = await createDeviceCode(d.pool, {
            deviceHash: c.deviceHash,
            userCode: c.userCode,
            deviceName: body.name,
            expiresAt: new Date(d.clock() + LIFETIME_MS),
          });
          if (made)
            return {
              deviceCode: c.deviceCode,
              userCode: formatUserCode(c.userCode),
              verificationUrl: `${new URL(d.publicUrl).origin}/settings/access`,
              interval: POLL_SECONDS,
              expiresIn: LIFETIME_MS / 1000,
            };
        }
        throw new AppError('INTERNAL');
      },
    }),
    defineRoute({
      method: 'POST',
      path: '/cli/token',
      summary: 'Poll a command-line sign-in; the key is returned once, when it is approved',
      body: z.object({ deviceCode: z.string().min(1).max(200) }),
      response: z.discriminatedUnion('status', [
        z.object({ status: z.literal('pending') }),
        z.object({ status: z.literal('expired') }),
        z.object({ status: z.literal('approved'), key: z.string() }),
      ]),
      handler: async ({ body }) => {
        const got = await collectDeviceCode(
          d.pool,
          hashSessionToken(body.deviceCode),
          new Date(d.clock()),
        );
        return got.status === 'approved'
          ? { status: 'approved' as const, key: decryptSecret(got.keyEncrypted, d.encryptionKey) }
          : got;
      },
    }),
  ];
  const signedIn = [
    defineRoute({
      method: 'GET',
      path: '/cli/pending',
      summary: 'Which device a login code belongs to, so the person can check before approving',
      query: z.object({ code: userCode }),
      response: z.object({ deviceName: z.string() }),
      handler: async ({ query }) => {
        const found = await withTx(d.pool, (tx) =>
          lockPendingDeviceCode(tx, query.code, new Date(d.clock())),
        );
        if (!found) throw new AppError('NOT_FOUND');
        return { deviceName: found.deviceName };
      },
    }),
    defineRoute({
      method: 'POST',
      path: '/cli/approve',
      summary: 'Approve a command-line sign-in: makes an API key for that device',
      body: z.object({ code: userCode }),
      handler: async ({ body, userId }) => {
        await withTx(d.pool, async (tx) => {
          const pending = await lockPendingDeviceCode(tx, body.code, new Date(d.clock()));
          if (!pending) throw new AppError('NOT_FOUND');
          if (!(await hasRoom(tx, userId, 'api_keys', d.config.LIMIT_API_KEYS)))
            throw new AppError('LIMIT_REACHED', {
              limit: 'api_keys',
              max: d.config.LIMIT_API_KEYS,
            });
          const k = generateApiKey(d.pepper);
          await createApiKey(tx, {
            userId,
            name: `CLI: ${pending.deviceName}`,
            prefix: k.prefix,
            keyHash: k.hash,
          });
          await completeDeviceCode(tx, {
            id: pending.id,
            userId,
            keyEncrypted: encryptSecret(k.key, d.encryptionKey),
          });
        });
      },
    }),
  ];
  return { open, signedIn };
}

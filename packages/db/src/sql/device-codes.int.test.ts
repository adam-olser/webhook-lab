import pg from 'pg';
import { z } from 'zod';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { seedBase, type Seed } from '../testing/fixtures';
import { createTestDatabase } from '../testing/postgres';
import { deleteAccount } from './accounts';
import {
  collectDeviceCode,
  completeDeviceCode,
  createDeviceCode,
  lockPendingDeviceCode,
  purgeDeviceCodes,
} from './device-codes';
import { withTx } from '../tx';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: pg.Pool;
let seed: Seed;
const NOW = new Date('2026-06-01T12:00:00Z');
const later = (min: number) => new Date(NOW.getTime() + min * 60_000);

beforeAll(async () => {
  db = await createTestDatabase(inject('pgAdminUrl'));
  pool = new pg.Pool({ connectionString: db.url });
  pool.on('error', () => undefined);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});
beforeEach(async () => {
  seed = await seedBase(pool);
});

const start = (userCode = 'ABCD2345', deviceHash = 'h1', ttlMin = 10) =>
  createDeviceCode(pool, {
    deviceHash,
    userCode,
    deviceName: 'adam-laptop',
    expiresAt: later(ttlMin),
  });
const approve = (userCode = 'ABCD2345', now = NOW) =>
  withTx(pool, async (tx) => {
    const pending = await lockPendingDeviceCode(tx, userCode, now);
    if (!pending) return undefined;
    await completeDeviceCode(tx, { id: pending.id, userId: seed.userId, keyEncrypted: 'v1:key' });
    return pending;
  });

describe('device codes', () => {
  it('is pending until a person approves it, then hands the key over once', async () => {
    expect(await start()).toBe(true);
    expect(await collectDeviceCode(pool, 'h1', NOW)).toEqual({ status: 'pending' });
    expect(await approve()).toMatchObject({ deviceName: 'adam-laptop' });
    expect(await collectDeviceCode(pool, 'h1', NOW)).toEqual({
      status: 'approved',
      keyEncrypted: 'v1:key',
    });
    expect(await collectDeviceCode(pool, 'h1', NOW)).toEqual({ status: 'expired' }); // taken
  });

  it('cannot be approved twice, after it expired, or by a code that was never made', async () => {
    await start();
    expect(await approve()).toBeDefined();
    expect(await approve()).toBeUndefined();
    await start('WXYZ6789', 'h2', 10);
    expect(await approve('WXYZ6789', later(11))).toBeUndefined();
    expect(await approve('NOPE2345')).toBeUndefined();
  });

  it('does not tell an unknown secret from an expired one', async () => {
    await start('ABCD2345', 'h1', 10);
    expect(await collectDeviceCode(pool, 'h1', later(11))).toEqual({ status: 'expired' });
    expect(await collectDeviceCode(pool, 'unknown', NOW)).toEqual({ status: 'expired' });
  });

  it('does not hand over a key that was approved too late to collect', async () => {
    await start();
    await approve();
    expect(await collectDeviceCode(pool, 'h1', later(11))).toEqual({ status: 'expired' });
    expect(
      z
        .object({ n: z.coerce.number() })
        .parse((await pool.query('SELECT count(*) AS n FROM device_codes')).rows[0]).n,
    ).toBe(0);
  });

  it('refuses a user code that is already taken, so the caller can pick another', async () => {
    await start();
    expect(await start('ABCD2345', 'h2')).toBe(false);
  });

  it('is cleared out once expired, and goes with the account', async () => {
    await start('ABCD2345', 'h1', 10);
    await start('WXYZ6789', 'h2', 60);
    expect(await purgeDeviceCodes(pool, later(30))).toBe(1);
    await approve('WXYZ6789');
    expect(await withTx(pool, (tx) => deleteAccount(tx, seed.userId))).toBe('deleted');
  });
});

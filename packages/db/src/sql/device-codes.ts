import { z } from 'zod';
import { select, type Queryable } from './query';

/** Starts a device login. False when the short code is taken, so the caller makes another. */
export async function createDeviceCode(
  db: Queryable,
  v: { deviceHash: string; userCode: string; deviceName: string; expiresAt: Date },
): Promise<boolean> {
  const rows = await select(
    db,
    z.object({ id: z.string() }),
    `INSERT INTO device_codes (device_hash, user_code, device_name, expires_at)
     VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`,
    [v.deviceHash, v.userCode, v.deviceName, v.expiresAt],
  );
  return rows.length > 0;
}

/** A login that is still waiting, locked so two approvals cannot both take it. In a transaction. */
export async function lockPendingDeviceCode(
  tx: Queryable,
  userCode: string,
  now: Date,
): Promise<{ id: string; deviceName: string } | undefined> {
  const [row] = await select(
    tx,
    z.object({ id: z.string(), deviceName: z.string() }),
    `SELECT id, device_name AS "deviceName" FROM device_codes
      WHERE user_code = $1 AND user_id IS NULL AND expires_at > $2 FOR UPDATE`,
    [userCode, now],
  );
  return row;
}

export async function completeDeviceCode(
  tx: Queryable,
  v: { id: string; userId: string; keyEncrypted: string },
): Promise<void> {
  await tx.query(`UPDATE device_codes SET user_id = $2, key_encrypted = $3 WHERE id = $1`, [
    v.id,
    v.userId,
    v.keyEncrypted,
  ]);
}

export type Collected =
  | { readonly status: 'pending' }
  | { readonly status: 'expired' }
  | { readonly status: 'approved'; readonly keyEncrypted: string };

/**
 * What the device polling with this secret gets. An approved login is deleted as it is read, so the
 * key leaves once. An unknown secret and an expired one answer the same, so the poll tells nobody
 * which secrets exist.
 */
export async function collectDeviceCode(
  db: Queryable,
  deviceHash: string,
  now: Date,
): Promise<Collected> {
  const [taken] = await select(
    db,
    z.object({ keyEncrypted: z.string(), expiresAt: z.date() }),
    `DELETE FROM device_codes WHERE device_hash = $1 AND user_id IS NOT NULL
     RETURNING key_encrypted AS "keyEncrypted", expires_at AS "expiresAt"`,
    [deviceHash],
  );
  if (taken)
    return taken.expiresAt > now
      ? { status: 'approved', keyEncrypted: taken.keyEncrypted }
      : { status: 'expired' };
  const [waiting] = await select(
    db,
    z.object({ id: z.string() }),
    `SELECT id FROM device_codes WHERE device_hash = $1 AND expires_at > $2`,
    [deviceHash, now],
  );
  return waiting ? { status: 'pending' } : { status: 'expired' };
}

/** Retention: logins nobody finished. */
export async function purgeDeviceCodes(db: Queryable, now: Date): Promise<number> {
  const rows = await select(
    db,
    z.object({ id: z.string() }),
    `DELETE FROM device_codes WHERE expires_at < $1 RETURNING id`,
    [now],
  );
  return rows.length;
}

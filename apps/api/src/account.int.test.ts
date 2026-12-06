import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { csrf, useAuthHarness } from './testing/auth-harness';

const h = useAuthHarness();
const PHRASE = 'delete my account';

const del = (confirm: string, headers: Record<string, string> = { authorization: h.bearer() }) =>
  h.app().inject({
    method: 'POST',
    url: '/api/v1/account/delete',
    headers,
    payload: { confirm },
  });
const users = async () =>
  z
    .object({ n: z.coerce.number() })
    .parse((await h.pool().query('SELECT count(*) AS n FROM users')).rows[0]).n;
const me = () =>
  h.app().inject({
    method: 'GET',
    url: '/api/v1/auth/session',
    headers: { authorization: h.bearer() },
  });

describe('POST /account/delete', () => {
  it('deletes the account and its data when the phrase is typed, and the key stops working', async () => {
    await h
      .pool()
      .query(`INSERT INTO sources (user_id, name, ingest_key) VALUES ($1,'s','k1')`, [h.userId()]);
    await h
      .pool()
      .query(`INSERT INTO sources (user_id, name, ingest_key) VALUES ($1,'s','k2')`, [
        h.otherUserId(),
      ]);
    expect((await del(PHRASE)).statusCode).toBe(204);
    expect(await users()).toBe(1);
    expect(await h.sourcesCount()).toBe(1); // the other account's source stays
    expect((await me()).statusCode).toBe(401);
  });

  it('works from a signed-in browser session as well', async () => {
    const session = await h.session();
    const res = await del(PHRASE, { cookie: session.cookie, ...csrf });
    expect(res.statusCode).toBe(204);
    expect(await users()).toBe(1);
  });

  it('changes nothing unless the phrase is exact', async () => {
    for (const wrong of ['', 'delete', 'Delete my account', `${PHRASE} `]) {
      const res = await del(wrong);
      expect(res.statusCode).toBe(400);
    }
    expect(await users()).toBe(2);
  });

  it('refuses the operator account', async () => {
    await h.pool().query('UPDATE users SET unlimited = true WHERE id = $1', [h.userId()]);
    const res = await del(PHRASE);
    expect(res.statusCode).toBe(403);
    expect(await users()).toBe(2);
  });

  it('needs a sign-in', async () => {
    const res = await h.app().inject({
      method: 'POST',
      url: '/api/v1/account/delete',
      payload: { confirm: PHRASE },
    });
    expect(res.statusCode).toBe(401);
    expect(await users()).toBe(2);
  });
});

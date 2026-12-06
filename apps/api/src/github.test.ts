import { Secret } from '@webhook-lab/core';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { createGithubClient, lookupGithubLogin } from './github';

const client = createGithubClient({ clientId: 'Iv1.abc', clientSecret: new Secret('shh-secret') });
const reply = (body: unknown, status = 200) =>
  Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));

type Init = RequestInit & { headers: Record<string, string> };
let fetchMock: Mock<(url: string, init: Init) => Promise<Response>>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const call = (n = 0) => {
  const [url, init] = fetchMock.mock.calls[n] as [
    string,
    RequestInit & { headers: Record<string, string> },
  ];
  return { url, init };
};
const exchange = (code = 'c0de') =>
  client.exchangeCode({ code, verifier: 'v3rifier', redirectUri: 'https://lab.example.org/cb' });

describe('exchangeCode', () => {
  it('posts the code and the PKCE verifier to the one token url', async () => {
    fetchMock.mockReturnValue(reply({ access_token: 'gho_abc', token_type: 'bearer' }));
    await exchange();
    const { url, init } = call();
    expect(url).toBe('https://github.com/login/oauth/access_token');
    expect(init.method).toBe('POST');
    expect(init.headers.accept).toBe('application/json');
    expect(JSON.parse(typeof init.body === 'string' ? init.body : '')).toEqual({
      client_id: 'Iv1.abc',
      client_secret: 'shh-secret',
      code: 'c0de',
      redirect_uri: 'https://lab.example.org/cb',
      code_verifier: 'v3rifier',
    });
  });

  it('never follows a redirect and never waits forever', async () => {
    fetchMock.mockReturnValue(reply({ access_token: 'gho_abc' }));
    await exchange();
    const { init } = call();
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('keeps the destination fixed whatever the code says', async () => {
    fetchMock.mockReturnValue(reply({ access_token: 'gho_abc' }));
    await exchange('x/../../evil?z=1#frag');
    expect(call().url).toBe('https://github.com/login/oauth/access_token');
  });

  it('returns the access token as a Secret that never prints', async () => {
    fetchMock.mockReturnValue(reply({ access_token: 'gho_abc' }));
    const r = await exchange();
    expect(r.ok && r.accessToken.reveal()).toBe('gho_abc');
    expect(JSON.stringify(r)).not.toContain('gho_abc');
    expect(String(r.ok && r.accessToken)).toBe('[redacted]');
  });

  it.each([
    ['an error GitHub reports with a 200', () => reply({ error: 'bad_verification_code' })],
    ['a failing status', () => reply({ access_token: 'x' }, 500)],
    ['a body that is not JSON', () => reply('<html>nope</html>')],
    ['a body of the wrong shape', () => reply({ access_token: 42 })],
    ['a response far larger than any answer should be', () => reply('x'.repeat(200_000))],
    ['a network failure', () => Promise.reject(new Error('boom'))],
  ])('fails closed on %s, without throwing', async (_name, make) => {
    fetchMock.mockImplementation(make);
    expect(await exchange()).toEqual({ ok: false });
  });
});

describe('fetchUser', () => {
  const token = new Secret('gho_abc');

  it('asks the one user url with the token, and returns the id as a string', async () => {
    fetchMock.mockReturnValue(
      reply({ id: 583231, login: 'octocat', created_at: '2011-01-25T18:44:36Z' }),
    );
    expect(await client.fetchUser(token)).toEqual({
      ok: true,
      id: '583231',
      login: 'octocat',
      createdAt: Date.parse('2011-01-25T18:44:36Z'),
    });
    const { url, init } = call();
    expect(url).toBe('https://api.github.com/user');
    expect(init.method ?? 'GET').toBe('GET');
    expect(init.headers.authorization).toBe('Bearer gho_abc');
    expect(init.headers.accept).toBe('application/vnd.github+json');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ['an unauthorised answer', () => reply({ message: 'Bad credentials' }, 401)],
    ['an id that is not a whole number', () => reply({ id: 'abc', login: 'x' })],
    ['an id of zero', () => reply({ id: 0, login: 'x' })],
    ['a missing login', () => reply({ id: 5, created_at: '2011-01-25T18:44:36Z' })],
    ['a missing creation time', () => reply({ id: 5, login: 'x' })],
    ['a creation time that is not a time', () => reply({ id: 5, login: 'x', created_at: 'soon' })],
    ['a body that is not JSON', () => reply('nope')],
    ['a network failure', () => Promise.reject(new Error('boom'))],
  ])('fails closed on %s, without throwing', async (_name, make) => {
    fetchMock.mockImplementation(make);
    expect(await client.fetchUser(token)).toEqual({ ok: false });
  });
});

describe('lookupGithubLogin', () => {
  it('asks the one users url for a login and returns its numeric id', async () => {
    fetchMock.mockReturnValue(reply({ id: 583231, login: 'octocat' }));
    expect(await lookupGithubLogin('octocat')).toEqual({ id: '583231', login: 'octocat' });
    const { url, init } = call();
    expect(url).toBe('https://api.github.com/users/octocat');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each(['a', 'A1', 'a-b-c', 'x'.repeat(39)])('accepts the login %s', async (login) => {
    fetchMock.mockReturnValue(reply({ id: 1, login }));
    expect(await lookupGithubLogin(login)).toEqual({ id: '1', login });
  });

  it.each([
    '',
    ' ',
    '../user',
    'a/b',
    'a?b=1',
    'a#b',
    'octo cat',
    '-leading',
    'trailing-',
    'a--b',
    'x'.repeat(40),
    'caf\u00e9',
    'a%2Fb',
  ])('never makes a request for the login %j', async (login) => {
    expect(await lookupGithubLogin(login)).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gives up quietly when GitHub does not know the login or fails', async () => {
    fetchMock.mockReturnValue(reply({ message: 'Not Found' }, 404));
    expect(await lookupGithubLogin('nobody')).toBeUndefined();
    fetchMock.mockImplementation(() => Promise.reject(new Error('boom')));
    expect(await lookupGithubLogin('nobody')).toBeUndefined();
  });
});

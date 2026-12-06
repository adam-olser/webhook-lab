import { describe, expect, it, vi } from 'vitest';
import { urlOf } from './test-util.js';
import { WebhookLab, WebhookLabError } from './client.js';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const sources = { items: [{ name: 'orders', ingestKey: 'k-orders' }] };

/** A fake server: the source list, then whatever the test makes ingest answer in turn. */
function server(...ingest: Response[]) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const queue = [...ingest];
  const fetchFake = vi.fn((url: string | URL | Request, init?: RequestInit) => {
    const u = urlOf(url);
    calls.push({ url: u, init });
    if (u.includes('/api/v1/sources')) return Promise.resolve(json(sources));
    return Promise.resolve(queue.shift() ?? json({ eventId: 'e-default' }, 202));
  });
  const sleeps: number[] = [];
  const client = new WebhookLab({
    baseUrl: 'https://lab.example.org/',
    apiKey: 'whk_test',
    fetch: fetchFake,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
  });
  return { client, calls, sleeps };
}

describe('WebhookLab.send', () => {
  it('finds the source by name with the key, then posts the event as JSON to its ingest url', async () => {
    const { client, calls } = server(json({ eventId: 'e1' }, 202));
    expect(await client.send('orders', { type: 'order.created', id: 1 })).toEqual({
      eventId: 'e1',
      duplicate: false,
    });
    expect(calls[0]?.url).toBe('https://lab.example.org/api/v1/sources?limit=200');
    expect(new Headers(calls[0]?.init?.headers).get('authorization')).toBe('Bearer whk_test');
    expect(calls[1]?.url).toBe('https://lab.example.org/api/v1/ingest/k-orders');
    expect(calls[1]?.init?.body).toBe('{"type":"order.created","id":1}');
    expect(new Headers(calls[1]?.init?.headers).get('content-type')).toBe('application/json');
  });

  it('copes with any number of slashes at the end of the address', async () => {
    const fetchFake = vi.fn((url: string | URL | Request) =>
      Promise.resolve(json({ ...sources, url: urlOf(url) })),
    );
    const lab = new WebhookLab({
      baseUrl: `https://lab.example.org${'/'.repeat(5000)}`,
      apiKey: 'k',
      fetch: fetchFake,
    });
    await lab.send('orders', {});
    expect(urlOf(fetchFake.mock.calls[0]?.[0] ?? '')).toBe(
      'https://lab.example.org/api/v1/sources?limit=200',
    );
  });

  it('asks for the sources only once, however many events it sends', async () => {
    const { client, calls } = server();
    await client.send('orders', {});
    await client.send('orders', {});
    expect(calls.filter((c) => c.url.includes('/sources'))).toHaveLength(1);
  });

  it('says so when no source has that name', async () => {
    const { client } = server();
    await expect(client.send('nope', {})).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('reports a duplicate (a 200) as one', async () => {
    const { client } = server(json({ eventId: 'e1', duplicate: true }, 200));
    expect((await client.send('orders', {})).duplicate).toBe(true);
  });

  it('waits out a rate limit that clears soon, up to three tries', async () => {
    const limited = () => json({ error: { code: 'RATE_LIMITED' } }, 429, { 'retry-after': '2' });
    const { client, sleeps } = server(limited(), limited(), json({ eventId: 'e2' }, 202));
    expect((await client.send('orders', {})).eventId).toBe('e2');
    expect(sleeps).toEqual([2000, 2000]);
    const again = server(limited(), limited(), limited());
    await expect(again.client.send('orders', {})).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('does not wait out the daily limit, and carries its code', async () => {
    const { client, sleeps } = server(
      json({ error: { code: 'DAILY_LIMIT_REACHED' } }, 429, { 'retry-after': '3600' }),
    );
    const err: unknown = await client.send('orders', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WebhookLabError);
    expect(err).toMatchObject({ status: 429, code: 'DAILY_LIMIT_REACHED' });
    expect(sleeps).toEqual([]);
  });

  it('does not retry any other refusal', async () => {
    const { client, calls } = server(json({ error: { code: 'INVALID_SIGNATURE' } }, 401));
    await expect(client.send('orders', {})).rejects.toMatchObject({ code: 'INVALID_SIGNATURE' });
    expect(calls.filter((c) => c.url.includes('/ingest/'))).toHaveLength(1);
  });
});

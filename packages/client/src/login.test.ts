import { describe, expect, it, vi } from 'vitest';
import { urlOf } from './test-util.js';
import { deviceLogin } from './login.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function server(polls: unknown[]) {
  const queue = [...polls];
  const urls: string[] = [];
  const fetchFake = vi.fn((url: string | URL | Request) => {
    const u = urlOf(url);
    urls.push(u);
    if (u.endsWith('/cli/device'))
      return Promise.resolve(
        json({
          deviceCode: 'secret',
          userCode: 'ABCD-2345',
          verificationUrl: 'https://lab.example.org/settings/access',
          interval: 5,
          expiresIn: 600,
        }),
      );
    return Promise.resolve(json(queue.shift() ?? { status: 'pending' }));
  });
  return { fetchFake, urls };
}
const base = { baseUrl: 'https://lab.example.org', deviceName: 'laptop' };

describe('deviceLogin', () => {
  it('shows the code, polls until it is approved, and returns the key', async () => {
    const { fetchFake, urls } = server([
      { status: 'pending' },
      { status: 'approved', key: 'whk_abc' },
    ]);
    const shown: string[] = [];
    const sleeps: number[] = [];
    const key = await deviceLogin({
      ...base,
      fetch: fetchFake,
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
      onCode: ({ userCode, verificationUrl }) => shown.push(`${userCode} ${verificationUrl}`),
    });
    expect(key).toBe('whk_abc');
    expect(shown).toEqual(['ABCD-2345 https://lab.example.org/settings/access']);
    expect(sleeps).toEqual([5000, 5000]); // the interval the server asked for
    expect(urls.filter((u) => u.endsWith('/cli/token'))).toHaveLength(2);
  });

  it('gives up when the server says the code expired', async () => {
    const { fetchFake } = server([{ status: 'expired' }]);
    await expect(
      deviceLogin({
        ...base,
        fetch: fetchFake,
        sleep: () => Promise.resolve(),
        onCode: () => undefined,
      }),
    ).rejects.toMatchObject({ code: 'EXPIRED' });
  });
});

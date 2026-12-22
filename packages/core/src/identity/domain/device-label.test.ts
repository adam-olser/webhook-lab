import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { deviceLabel } from './device-label';

const UA = {
  safariMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  chromeMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  chromeWin:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  edgeWin:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:125.0) Gecko/20100101 Firefox/125.0',
  chromeLinux:
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  safariIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  chromeIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1',
  safariIpad:
    'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  chromeAndroid:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
  firefoxAndroid: 'Mozilla/5.0 (Android 14; Mobile; rv:125.0) Gecko/125.0 Firefox/125.0',
  operaMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 OPR/110.0.0.0',
  chromeOs:
    'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};

describe('deviceLabel', () => {
  it.each([
    ['safariMac', 'Safari on macOS'],
    ['chromeMac', 'Chrome on macOS'],
    ['chromeWin', 'Chrome on Windows'],
    ['edgeWin', 'Edge on Windows'],
    ['firefoxLinux', 'Firefox on Linux'],
    ['chromeLinux', 'Chrome on Linux'],
    ['safariIphone', 'Safari on iOS'],
    ['chromeIphone', 'Chrome on iOS'],
    ['safariIpad', 'Safari on iOS'],
    ['chromeAndroid', 'Chrome on Android'],
    ['firefoxAndroid', 'Firefox on Android'],
    ['operaMac', 'Opera on macOS'],
    ['chromeOs', 'Chrome on ChromeOS'],
  ] as const)('%s reads as %s', (key, label) => {
    expect(deviceLabel(UA[key])).toBe(label);
  });

  it('says Unknown device when there is nothing to go on', () => {
    expect(deviceLabel(undefined)).toBe('Unknown device');
    expect(deviceLabel('')).toBe('Unknown device');
    expect(deviceLabel('curl/8.7.1')).toBe('Unknown device');
  });

  it('keeps what it knows when it knows only half', () => {
    expect(deviceLabel('SomeBrowser (Windows NT 10.0)')).toBe('Unknown browser on Windows');
    expect(deviceLabel('Chrome/124.0.0.0')).toBe('Chrome');
  });

  it('only ever returns a label from its own small vocabulary, never the input', async () => {
    const allowed =
      /^(Unknown device|(Safari|Chrome|Firefox|Edge|Opera|Unknown browser)( on (macOS|Windows|Linux|iOS|Android|ChromeOS))?)$/;
    await fc.assert(
      fc.property(fc.string({ maxLength: 400 }), (input) => {
        const label = deviceLabel(input);
        expect(label.length).toBeLessThanOrEqual(60);
        expect(label).toMatch(allowed);
      }),
    );
    expect(deviceLabel('<script>alert(1)</script> Windows NT')).toBe('Unknown browser on Windows');
  });
});

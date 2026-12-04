import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { beforeAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
let out: string;
let html: string;
let css: string;

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), 'web-dist-'));
  await build({ root, logLevel: 'silent', build: { outDir: out, emptyOutDir: true } });
  html = readFileSync(join(out, 'index.html'), 'utf8');
  css = readdirSync(join(out, 'assets'))
    .filter((f) => f.endsWith('.css'))
    .map((f) => readFileSync(join(out, 'assets', f), 'utf8'))
    .join('\n');
}, 60_000);

/** The API sends `default-src 'self'` and no inline scripts. The built page has to live with that. */
describe('the built page under the content security policy', () => {
  it('has no inline script, inline style element or event handler attribute', () => {
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>/i);
    expect(html).not.toMatch(/<style[\s>]/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
  });

  it('loads every script, stylesheet and icon from this site, never another host', () => {
    const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1] ?? '');
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.filter((u) => /^(https?:)?\/\//i.test(u))).toEqual([]);
  });

  it('has fonts as files of its own, not inlined as data, and no external stylesheet imports', () => {
    expect(css).toMatch(/@font-face/);
    expect(css).not.toMatch(/data:(font|application\/(font|x-font))/i);
    expect(css).not.toMatch(/url\(\s*["']?(https?:)?\/\//i);
    expect(css).not.toMatch(/@import/i);
  });
});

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

/** The docs are static pages from the markdown in apps/web/docs, under the same policy. */
describe('the built docs', () => {
  const docs = join(root, 'docs');
  const slugs = readdirSync(docs)
    .filter((f) => f.endsWith('.md'))
    .map((f) => f.replace(/\.md$/, '').replace(/^\d+-/, ''))
    .map((slug) => (slug === 'index' ? '' : slug));
  const page = (slug: string) => readFileSync(join(out, 'docs', slug, 'index.html'), 'utf8');

  it('has a page for every markdown file', () => {
    expect(slugs.length).toBeGreaterThan(1);
    for (const slug of slugs) expect(page(slug)).toContain('<title>');
  });

  it('links the app stylesheet, which is a file of the build', () => {
    const files = readdirSync(join(out, 'assets'));
    for (const slug of slugs) {
      const href = /<link rel="stylesheet" href="\/assets\/([^"]+)"/.exec(page(slug))?.[1];
      expect(files).toContain(href);
    }
  });

  it('has no inline script, inline style or event handler, and loads nothing from another host', () => {
    for (const slug of slugs) {
      const html = page(slug);
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toMatch(/<style[\s>]/i);
      expect(html).not.toMatch(/\sstyle\s*=/i);
      expect(html).not.toMatch(/\son[a-z]+\s*=/i);
      // A link to another site is fine to follow; nothing is loaded from one.
      expect(html).not.toMatch(/<(?:script|img|iframe)[^>]+src="(?:https?:)?\/\//i);
      expect(html).not.toMatch(/<link[^>]+href="(?:https?:)?\/\//i);
    }
  });

  it('does not use the dashboard bundle: the docs need no script at all', () => {
    for (const slug of slugs) expect(page(slug)).not.toMatch(/type="module"/);
  });

  it('has the API reference, generated from the OpenAPI document, in the navigation of every page', () => {
    const reference = page('api-reference');
    expect(reference).toContain('<title>API reference · Webhook Lab docs</title>');
    expect(reference).toContain('GET /api/v1/events');
    for (const slug of slugs) expect(page(slug)).toContain('href="/docs/api-reference"');
  });
});

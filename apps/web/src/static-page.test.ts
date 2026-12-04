import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const html = read('../index.html');
// Text, not formatting: prettier is free to wrap a sentence over several lines.
const flat = html.replace(/\s+/g, ' ');
const showcase = read('./Showcase.tsx');
const publicRoutes = read('../../api/src/routes/public.ts');

const HEADLINE = 'Every event in. Every delivery out. Every attempt on record.';
const STEPS = [
  [
    'A source gets an event',
    'Each source has its own ingest URL. Signed sources are verified before anything is stored.',
  ],
  [
    'Saved before it is sent',
    'The event and one delivery per subscribed endpoint commit in a single transaction.',
  ],
  [
    'Signed, retried, never lost',
    'Every request is signed with Standard Webhooks and retried with backoff on failure.',
  ],
  [
    'Every attempt on record',
    'Status, latency and response are kept per attempt, and any delivery can be replayed.',
  ],
] as const;

/** What a crawler, a link preview or a reader with scripts off gets: no JavaScript is run. */
describe('the page before any script runs', () => {
  it('says what the product does, once, as the headline', () => {
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain(`<h1>${HEADLINE}</h1>`);
  });

  it('puts that text inside the app root, so it shows until the app takes over', () => {
    const root = /<div id="root">([\s\S]*?)<\/div>\s*<script/.exec(html)?.[1] ?? '';
    expect(root).toContain(HEADLINE);
    for (const [title] of STEPS) expect(root).toContain(title);
  });

  it('explains the four steps, with the same words as the live page', () => {
    for (const [title, text] of STEPS) {
      expect(flat).toContain(title);
      expect(flat).toContain(text);
      expect(showcase).toContain(title);
      expect(showcase).toContain(text);
    }
    expect(showcase).toContain(HEADLINE);
  });

  it('says what the page shows and what it never shows', () => {
    expect(flat).toContain('aggregate activity only');
    expect(flat).toContain('no payloads, URLs or credentials');
  });

  it('tells a reader with scripts off that the numbers need them', () => {
    expect(html).toMatch(/<noscript>[\s\S]*live numbers[\s\S]*<\/noscript>/i);
  });
});

describe('the page head', () => {
  const meta = (attr: string, name: string) =>
    new RegExp(`<meta\\s+(?:[^>]*\\s)?${attr}="${name}"[^>]*>`, 'i').exec(html)?.[0] ?? '';
  const content = (tag: string) => /content="([^"]*)"/.exec(tag)?.[1] ?? '';

  it('has a description of a sensible length, and a title', () => {
    const description = content(meta('name', 'description'));
    expect(description.length).toBeGreaterThanOrEqual(50);
    expect(description.length).toBeLessThanOrEqual(160);
    expect(html).toMatch(/<title>[^<]{3,}<\/title>/);
  });

  it('has what link previews read: title, description and type', () => {
    expect(content(meta('property', 'og:title'))).not.toBe('');
    expect(content(meta('property', 'og:description'))).not.toBe('');
    expect(content(meta('property', 'og:type'))).toBe('website');
    expect(content(meta('name', 'twitter:card'))).toBe('summary');
  });

  it('colours the browser bar for both colour schemes', () => {
    expect(html).toMatch(
      /name="theme-color"[^>]*content="#0b0e13"[^>]*prefers-color-scheme: dark/i,
    );
    expect(html).toMatch(
      /name="theme-color"[^>]*content="#f6f6f3"[^>]*prefers-color-scheme: light/i,
    );
  });
});

describe('robots.txt', () => {
  const robots = read('../public/robots.txt');

  it('welcomes crawlers, and keeps them off the ingest urls', () => {
    expect(robots).toMatch(/^User-agent: \*$/m);
    expect(robots).toMatch(/^Allow: \/$/m);
    expect(robots).toMatch(/^Disallow: \/api\/v1\/ingest\/$/m);
  });

  it('does not hide the public read-only data', () => {
    expect(robots).not.toMatch(/Disallow: \/api\/v1\/public/);
  });
});

describe('llms.txt', () => {
  const llms = read('../public/llms.txt');

  it('introduces the project and says what is never shown', () => {
    expect(llms).toMatch(/^# Webhook Lab$/m);
    expect(llms).toContain('no payloads');
  });

  it('lists only public routes that really exist, with no authentication', () => {
    const listed = [...llms.matchAll(/\]\((\/api\/v1\/public\/[a-z]+)/g)].map((m) => m[1] ?? '');
    expect(listed.length).toBeGreaterThanOrEqual(3);
    for (const path of listed) expect(publicRoutes).toContain(path.replace('/api/v1', ''));
  });
});

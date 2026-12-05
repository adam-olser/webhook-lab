import { describe, expect, it } from 'vitest';
import { docFileName, parseDocs, renderPage } from './render';

const sources = [
  {
    file: '02-concepts.md',
    markdown:
      '# Concepts\n\nThe words used here.\n\n## Source\n\nWhere events come in.\n\n## Endpoint\n\nWhere they go.\n\n## Delivery\n\nOne event to one endpoint.\n',
  },
  {
    file: 'index.md',
    markdown:
      '# Webhook Lab docs\n\nStart [here](01-getting-started.md) or read [concepts](02-concepts.md).\n',
  },
  {
    file: '01-getting-started.md',
    markdown: '# Getting started\n\nSend your first **event** in five minutes.\n',
  },
];

describe('parseDocs', () => {
  const pages = parseDocs(sources);

  it('puts the index first and the rest in numeric order, with clean slugs', () => {
    expect(pages.map((p) => p.slug)).toEqual(['', 'getting-started', 'concepts']);
  });

  it('takes the title from the first heading and the description from the first paragraph', () => {
    expect(pages[1]).toMatchObject({
      title: 'Getting started',
      description: 'Send your first event in five minutes.',
    });
  });

  it('lists the second-level headings, with ids, for the page contents', () => {
    expect(pages[2]?.headings).toEqual([
      { id: 'source', text: 'Source' },
      { id: 'endpoint', text: 'Endpoint' },
      { id: 'delivery', text: 'Delivery' },
    ]);
  });

  it('names the file each page is written to', () => {
    expect(pages.map((p) => docFileName(p.slug))).toEqual([
      'docs/index.html',
      'docs/getting-started/index.html',
      'docs/concepts/index.html',
    ]);
  });
});

describe('markdown', () => {
  const body = (markdown: string) =>
    renderPage(
      parseDocs([{ file: 'index.md', markdown: `# T\n\n${markdown}` }])[0] ?? fail(),
      [],
      undefined,
    );
  const fail = (): never => {
    throw new Error('no page');
  };

  it('gives headings an id so a section can be linked to', () => {
    expect(body('## Retries and replays')).toContain('<h2 id="retries-and-replays">');
  });

  it('keeps code as text: nothing in a code block runs or renders', () => {
    const html = body('```js\nconst x = "<script>alert(1)</script>";\n```');
    expect(html).toContain('<pre><code class="language-js">');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('shows raw html in the source as text instead of passing it through', () => {
    const html = body('before <script>alert(1)</script> <img src=x onerror=alert(1)> after');
    expect(html).not.toMatch(/<script>alert/);
    expect(html).not.toMatch(/<img/);
    expect(html).toContain('&lt;script&gt;');
  });

  it('points links between pages at their addresses', () => {
    const html = renderPage(parseDocs(sources)[0] ?? fail(), parseDocs(sources), undefined);
    expect(html).toContain('href="/docs/getting-started"');
    expect(html).toContain('href="/docs/concepts"');
  });

  it('leaves app links alone and opens other sites safely', () => {
    const html = body('[events](/events) and [the spec](https://standardwebhooks.com/)');
    expect(html).toContain('href="/events"');
    expect(html).toContain('href="https://standardwebhooks.com/" rel="noopener noreferrer"');
  });

  it('renders tables', () => {
    expect(body('| a | b |\n|---|---|\n| 1 | 2 |')).toContain('<table>');
  });
});

describe('a page', () => {
  const pages = parseDocs(sources);
  const concepts =
    pages[2] ??
    (() => {
      throw new Error('no page');
    })();
  const html = renderPage(concepts, pages, '/assets/index-abc123.css');

  it('is a whole document with its own title, description and the app stylesheet', () => {
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<title>Concepts · Webhook Lab docs</title>');
    expect(html).toContain('<meta name="description" content="The words used here." />');
    expect(html).toContain('<meta name="viewport"');
    expect(html).toContain('<link rel="stylesheet" href="/assets/index-abc123.css" />');
  });

  it('has a navigation to every page, with the current one marked', () => {
    const nav = /<nav[^>]*aria-label="Documentation"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? '';
    for (const p of pages)
      expect(nav).toContain(p.slug === '' ? 'href="/docs"' : `href="/docs/${p.slug}"`);
    expect(nav).toMatch(/href="\/docs\/concepts"[^>]*aria-current="page"/);
    expect(nav.match(/aria-current/g)).toHaveLength(1);
  });

  it('links back to the public page and the dashboard', () => {
    expect(html).toContain('href="/"');
    expect(html).toContain('href="/events"');
  });

  it('lists what is on the page, when there is enough to list', () => {
    expect(html).toContain('href="#endpoint"');
    expect(renderPage(pages[1] ?? fail2(), pages, undefined)).not.toContain('On this page');
  });

  it('escapes what goes into the title and description', () => {
    const odd = parseDocs([
      { file: '01-odd.md', markdown: '# A <b> & "c"\n\nIt says "hi" & <i>bye</i>.\n' },
    ]);
    const out = renderPage(odd[0] ?? fail2(), odd, undefined);
    expect(out).toContain('<title>A &lt;b&gt; &amp; &quot;c&quot; · Webhook Lab docs</title>');
    expect(out).not.toMatch(/content="[^"]*"[^>]*"hi"/);
  });

  it('has no inline script, inline style or event handler: the page sits under a strict policy', () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<style/i);
    expect(html).not.toMatch(/\sstyle\s*=/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
  });
});

const fail2 = (): never => {
  throw new Error('no page');
};

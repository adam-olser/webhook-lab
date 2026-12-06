import { Marked, marked, type Token, type Tokens } from 'marked';

/**
 * Turns the markdown in `apps/web/docs` into static pages, at build time. No script, no inline
 * style and no raw HTML reaches the output, so the pages live under the same strict content
 * security policy as the app.
 */

export interface DocSource {
  readonly file: string;
  readonly markdown: string;
}
interface Heading {
  readonly id: string;
  readonly text: string;
}
export interface DocPage {
  /** '' for the docs index, otherwise `getting-started` (from `01-getting-started.md`). */
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly markdown: string;
  readonly headings: readonly Heading[];
  readonly order: number;
}

const SITE = 'Webhook Lab docs';

const escapeHtml = (s: string): string =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const slugify = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** Ids that never repeat on a page: a second "Example" becomes "example-2". */
function idFactory(): (text: string) => string {
  const seen = new Map<string, number>();
  return (text) => {
    const base = slugify(text) || 'section';
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}-${String(n)}`;
  };
}

/** The words of some inline markdown, without the markup. */
function plain(tokens: readonly Token[]): string {
  return tokens
    .map((t) => {
      if (t.type === 'html' || t.type === 'escape') return t.raw;
      if ('tokens' in t && Array.isArray(t.tokens)) return plain(t.tokens);
      return 'text' in t && typeof t.text === 'string' ? t.text : t.raw;
    })
    .join('');
}

export function parseDocs(sources: readonly DocSource[]): DocPage[] {
  return sources
    .map(({ file, markdown }): DocPage => {
      const name = file.replace(/\.md$/, '');
      const prefix = /^(\d+)-/.exec(name);
      const tokens = marked.lexer(markdown);
      const heading1 = tokens.find(
        (t): t is Tokens.Heading => t.type === 'heading' && t.depth === 1,
      );
      const paragraph = tokens.find((t): t is Tokens.Paragraph => t.type === 'paragraph');
      const id = idFactory();
      const headings: Heading[] = [];
      for (const t of tokens) {
        if (t.type !== 'heading' || (t.depth !== 2 && t.depth !== 3)) continue;
        const text = plain(t.tokens ?? []);
        const made = id(text);
        if (t.depth === 2) headings.push({ id: made, text });
      }
      return {
        slug: name === 'index' ? '' : name.replace(/^\d+-/, ''),
        title: heading1 ? plain(heading1.tokens) : SITE,
        description: paragraph ? plain(paragraph.tokens).trim() : '',
        markdown,
        headings,
        order: name === 'index' ? -1 : Number(prefix?.[1] ?? 999),
      };
    })
    .sort((a, b) => a.order - b.order);
}

export const docFileName = (slug: string): string =>
  slug === '' ? 'docs/index.html' : `docs/${slug}/index.html`;

const docHref = (slug: string): string => (slug === '' ? '/docs' : `/docs/${slug}`);

/** `concepts.md` and `02-concepts.md` are links between pages; they become the page addresses. */
function pageLink(href: string): string | undefined {
  const m = /^(?:\.\/)?(?:\d+-)?([a-z0-9-]+)\.md(#.*)?$/.exec(href);
  if (m === null) return undefined;
  return `${m[1] === 'index' ? '/docs' : `/docs/${m[1] ?? ''}`}${m[2] ?? ''}`;
}

function toHtml(markdown: string): string {
  const id = idFactory();
  const md = new Marked({
    gfm: true,
    async: false,
    renderer: {
      // Markup typed into the source is shown as text, never passed through.
      html: ({ text }) => escapeHtml(text),
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        if (depth !== 2 && depth !== 3) return `<h${String(depth)}>${inner}</h${String(depth)}>\n`;
        return `<h${String(depth)} id="${id(plain(tokens))}">${inner}</h${String(depth)}>\n`;
      },
      code: ({ text, lang }) =>
        `<pre><code${lang ? ` class="language-${escapeHtml(lang)}"` : ''}>${escapeHtml(text)}</code></pre>\n`,
      link({ href, tokens }) {
        const inner = this.parser.parseInline(tokens);
        const internal = pageLink(href);
        if (internal !== undefined) return `<a href="${escapeHtml(internal)}">${inner}</a>`;
        const external = /^https?:\/\//.test(href);
        return `<a href="${escapeHtml(href)}"${external ? ' rel="noopener noreferrer"' : ''}>${inner}</a>`;
      },
      image: ({ text }) => escapeHtml(text),
    },
  });
  return md.parse(markdown, { async: false });
}

export function renderPage(
  page: DocPage,
  all: readonly DocPage[],
  cssHref: string | undefined,
): string {
  const title = page.slug === '' ? SITE : `${page.title} · ${SITE}`;
  const nav = all
    .map((p) => {
      const current = p.slug === page.slug ? ' aria-current="page"' : '';
      return `<li><a href="${docHref(p.slug)}"${current}>${escapeHtml(p.slug === '' ? 'Overview' : p.title)}</a></li>`;
    })
    .join('');
  const toc =
    page.headings.length >= 3
      ? `<aside class="docs-toc" aria-label="On this page"><h2>On this page</h2><ul>${page.headings
          .map((h) => `<li><a href="#${h.id}">${escapeHtml(h.text)}</a></li>`)
          .join('')}</ul></aside>`
      : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(page.description)}" />
<meta property="og:title" content="${escapeHtml(title)}" />
<meta property="og:description" content="${escapeHtml(page.description)}" />
<meta property="og:type" content="article" />
<meta name="theme-color" content="#0b0e13" />
${cssHref === undefined ? '' : `<link rel="stylesheet" href="${escapeHtml(cssHref)}" />\n`}</head>
<body class="docs">
<header class="docs-head">
<a class="docs-brand" href="/docs">Webhook Lab <span>docs</span></a>
<span class="grow"></span>
<a href="/">Public page</a>
<a href="https://github.com/adam-olser/webhook-lab" rel="noopener noreferrer">Source</a>
<a class="btn small" href="/events">Dashboard</a>
</header>
<div class="docs-layout">
<nav class="docs-nav" aria-label="Documentation"><ul>${nav}</ul></nav>
<main class="docs-article">
${toHtml(page.markdown)}</main>
${toc}</div>
</body>
</html>
`;
}

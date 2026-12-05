import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { openApiDocument, openApiToMarkdown } from './openapi';
import { docFileName, parseDocs, renderPage } from './render';

/**
 * Builds `<dir>/*.md` into `docs/<page>/index.html`, styled with the app's own stylesheet, plus an
 * API reference made from the OpenAPI document at `openApiPath`. A missing document fails the
 * build rather than quietly leaving the reference out.
 */
export function docsPlugin(dir: string, openApiPath: string): Plugin {
  return {
    name: 'webhook-lab-docs',
    apply: 'build',
    buildStart() {
      for (const file of readdirSync(dir))
        if (file.endsWith('.md')) this.addWatchFile(join(dir, file));
    },
    generateBundle(_options, bundle) {
      const sources = readdirSync(dir)
        .filter((f) => f.endsWith('.md'))
        .map((file) => ({ file, markdown: readFileSync(join(dir, file), 'utf8') }));
      const reference = openApiToMarkdown(
        openApiDocument.parse(JSON.parse(readFileSync(openApiPath, 'utf8'))),
      );
      const pages = parseDocs([...sources, { file: '07-api-reference.md', markdown: reference }]);
      const css = Object.keys(bundle).find((f) => /^assets\/.+\.css$/.test(f));
      for (const page of pages)
        this.emitFile({
          type: 'asset',
          fileName: docFileName(page.slug),
          source: renderPage(page, pages, css === undefined ? undefined : `/${css}`),
        });
    },
  };
}

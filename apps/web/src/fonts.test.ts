import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const css = read('./styles.css');
const main = read('./main.tsx');

// token name, fontsource package
const FONTS = [
  ['--font-ui', 'inter'],
  ['--font-display', 'space-grotesk'],
  ['--font-mono', 'jetbrains-mono'],
] as const;

describe('self-hosted fonts', () => {
  it.each(FONTS)('%s uses the family that its fontsource package declares', (token, pkg) => {
    expect(main).toContain(`import '@fontsource-variable/${pkg}'`);
    const declared = /font-family: '([^']+)'/.exec(
      read(`../node_modules/@fontsource-variable/${pkg}/index.css`),
    )?.[1];
    expect(declared).toBeDefined();
    const stack = new RegExp(`${token}:\\s*([^;]+);`).exec(css)?.[1]?.trim();
    expect(stack?.startsWith(`'${declared ?? ''}'`)).toBe(true);
  });

  it('keeps a system font behind each webfont so text shows while it loads', () => {
    for (const [token] of FONTS) {
      const stack = new RegExp(`${token}:\\s*([^;]+);`).exec(css)?.[1] ?? '';
      expect(stack).toMatch(/system-ui|ui-monospace/);
    }
  });

  it('does not call out to a font host', () => {
    expect(css).not.toContain('fonts.googleapis.com');
    expect(read('../index.html')).not.toContain('fonts.googleapis.com');
  });
});

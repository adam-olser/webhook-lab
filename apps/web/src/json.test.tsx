// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Json } from './ui';

afterEach(cleanup);

const kind = (container: HTMLElement, text: string) =>
  [...container.querySelectorAll('span')].find((s) => s.textContent === text)?.className;

describe('Json', () => {
  it('colours keys, strings, numbers, booleans and null', () => {
    const { container } = render(
      <Json value={{ size: 512, style: 'rounded', has_logo: false, note: null }} />,
    );
    expect(kind(container, '"size"')).toBe('j-key');
    expect(kind(container, '512')).toBe('j-num');
    expect(kind(container, '"rounded"')).toBe('j-str');
    expect(kind(container, 'false')).toBe('j-bool');
    expect(kind(container, 'null')).toBe('j-null');
  });

  it('keeps the text exactly as pretty-printed JSON, so Copy and reading are unchanged', () => {
    const value = { a: [1, 2.5, -3e2], b: { c: 'x' } };
    const { container } = render(<Json value={value} />);
    expect(container.querySelector('pre')?.textContent).toBe(JSON.stringify(value, null, 2));
  });

  it('does not mistake numbers, words or colons inside a string for tokens', () => {
    const { container } = render(<Json value={{ msg: 'true 42: "null"' }} />);
    expect(kind(container, '"true 42: \\"null\\""')).toBe('j-str');
    expect(kind(container, '42')).toBeUndefined();
    expect(kind(container, 'true')).toBeUndefined();
  });
});

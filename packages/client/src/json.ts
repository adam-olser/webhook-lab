/** One field of something parsed from JSON, as `unknown`: the package takes no dependency to read it. */
export function field(o: unknown, key: string): unknown {
  if (typeof o !== 'object' || o === null) return undefined;
  const value: unknown = Reflect.get(o, key);
  return value;
}

export const str = (o: unknown, key: string): string => {
  const v = field(o, key);
  return typeof v === 'string' ? v : '';
};

/** Without trailing slashes, by a plain loop: a regular expression for this can run slowly on long input. */
export function trimSlashes(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === '/') end--;
  return text.slice(0, end);
}

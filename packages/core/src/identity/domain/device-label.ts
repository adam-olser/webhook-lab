// First match wins, so order matters: iPhone user agents say "Mac OS X", Android ones say "Linux",
// Edge and Opera say "Chrome", and Chrome says "Safari".
const SYSTEMS: readonly (readonly [RegExp, string])[] = [
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Android/, 'Android'],
  [/CrOS/, 'ChromeOS'],
  [/Windows/, 'Windows'],
  [/Macintosh|Mac OS X/, 'macOS'],
  [/Linux|X11/, 'Linux'],
];
const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/Edg(?:e|A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];
const MAX_INPUT = 512;

const firstMatch = (table: readonly (readonly [RegExp, string])[], ua: string) =>
  table.find(([re]) => re.test(ua))?.[1];

/**
 * A coarse "Safari on macOS" for the sessions list. The label comes from a fixed vocabulary, so
 * nothing from the raw User-Agent (or anything an attacker puts in it) is ever stored or shown.
 */
export function deviceLabel(userAgent: string | undefined): string {
  const ua = (userAgent ?? '').slice(0, MAX_INPUT);
  const browser = firstMatch(BROWSERS, ua);
  const system = firstMatch(SYSTEMS, ua);
  if (browser !== undefined && system !== undefined) return `${browser} on ${system}`;
  if (browser !== undefined) return browser;
  if (system !== undefined) return `Unknown browser on ${system}`;
  return 'Unknown device';
}

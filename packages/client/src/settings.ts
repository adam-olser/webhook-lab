import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** Where the hosted service lives; override with `--url` or `WEBHOOK_LAB_URL`. */
const DEFAULT_URL = 'https://webhook-lab-adamolser.duckdns.org';

export interface Settings {
  readonly url: string;
  readonly key: string | undefined;
}
type Env = Readonly<Record<string, string | undefined>>;

export const settingsPath = (env: Env): string =>
  join(env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'webhook-lab', 'config.json');

function readSaved(path: string): { url?: string; key?: string } {
  try {
    const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (typeof raw !== 'object' || raw === null) return {};
    const url = 'url' in raw && typeof raw.url === 'string' ? raw.url : undefined;
    const key = 'key' in raw && typeof raw.key === 'string' ? raw.key : undefined;
    return { ...(url === undefined ? {} : { url }), ...(key === undefined ? {} : { key }) };
  } catch {
    return {}; // no file, or one we cannot read: the same as not signed in
  }
}

/** The environment wins over the saved login, which wins over the default address. */
export function loadSettings(env: Env, path = settingsPath(env)): Settings {
  const saved = readSaved(path);
  return {
    url: env.WEBHOOK_LAB_URL ?? saved.url ?? DEFAULT_URL,
    key: env.WEBHOOK_LAB_KEY ?? saved.key,
  };
}

/** The key is a credential: the file is for the owner only. */
export function saveLogin(path: string, login: { url: string; key: string }): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(login), { mode: 0o600 });
}

export function forgetLogin(path: string): void {
  rmSync(path, { force: true });
}

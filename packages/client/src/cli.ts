import { hostname } from 'node:os';
import { WebhookLab, WebhookLabError } from './client.js';
import { deviceLogin } from './login.js';
import { forgetLogin, loadSettings, saveLogin, settingsPath } from './settings.js';

export interface Io {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  readonly readStdin: () => Promise<string>;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
}

const HELP = `webhook-lab: send events to Webhook Lab

  webhook-lab login [--url <address>] [--name <device>]   sign in; approve the code in the dashboard
  webhook-lab send <source> [<json>]                      send an event (JSON from the argument or stdin)
  webhook-lab logout                                      forget the saved key

Settings: WEBHOOK_LAB_URL and WEBHOOK_LAB_KEY override what login saved.`;

function option(args: readonly string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

/** Runs one command; returns the process exit code. Never prints the key. */
export async function run(args: readonly string[], io: Io): Promise<number> {
  const [command, ...rest] = args;
  const path = settingsPath(io.env);
  const settings = loadSettings(io.env, path);
  try {
    if (command === 'login') {
      const url = option(rest, '--url') ?? settings.url;
      const key = await deviceLogin({
        baseUrl: url,
        deviceName: option(rest, '--name') ?? hostname(),
        onCode: ({ userCode, verificationUrl }) => {
          io.out(`Open ${verificationUrl}, sign in, and enter this code:\n\n  ${userCode}\n`);
          io.out('Waiting for you to approve it...');
        },
        ...(io.fetch === undefined ? {} : { fetch: io.fetch }),
        ...(io.sleep === undefined ? {} : { sleep: io.sleep }),
      });
      saveLogin(path, { url, key });
      io.out(`Signed in to ${url}.`);
      return 0;
    }
    if (command === 'logout') {
      forgetLogin(path);
      io.out('Signed out.');
      return 0;
    }
    if (command === 'send') {
      const [source, inline] = rest;
      if (source === undefined) {
        io.err('Usage: webhook-lab send <source> [<json>]');
        return 2;
      }
      if (settings.key === undefined) {
        io.err('Not signed in. Run: webhook-lab login');
        return 1;
      }
      const raw = inline ?? (await io.readStdin());
      let event: unknown;
      try {
        event = JSON.parse(raw);
      } catch {
        io.err('The event is not valid JSON.');
        return 2;
      }
      const client = new WebhookLab({
        baseUrl: settings.url,
        apiKey: settings.key,
        ...(io.fetch === undefined ? {} : { fetch: io.fetch }),
        ...(io.sleep === undefined ? {} : { sleep: io.sleep }),
      });
      const sent = await client.send(source, event);
      io.out(`${sent.duplicate ? 'Already received' : 'Sent'}: ${sent.eventId}`);
      return 0;
    }
    io.out(HELP);
    return command === undefined || command === 'help' || command === '--help' ? 0 : 2;
  } catch (e: unknown) {
    io.err(
      e instanceof WebhookLabError
        ? e.message
        : `Failed: ${e instanceof Error ? e.message : 'unknown error'}`,
    );
    return 1;
  }
}

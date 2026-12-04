import { loadConfig } from '@webhook-lab/core';
import pg from 'pg';
import { issueKey } from './operator';

const USAGE = `usage: create-key <email-or-user-id> [--new-user]

Prints a new API key for an existing user (shown once). A user is created only with --new-user,
and only from an email, so a typo cannot silently make a second, empty account.`;

const args = process.argv.slice(2);
const newUser = args.includes('--new-user');
const [ref] = args.filter((a) => !a.startsWith('--'));
if (ref === undefined) {
  process.stderr.write(`${USAGE}\n`);
  process.exit(2);
}

const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.DATABASE_URL });
const result = await issueKey(pool, config.API_KEY_HASH_SECRET, { ref, newUser });
await pool.end();

if (result.ok) {
  if (result.created) process.stdout.write('Created a new user.\n');
  process.stdout.write(`API key (shown once): ${result.key}\n`);
} else {
  process.stderr.write(
    result.reason === 'no_such_user'
      ? 'No such user, and nothing was created. Check the email, or pass --new-user to create one.\n'
      : 'A new user needs an email address, and nothing was created.\n',
  );
  process.exitCode = 1;
}

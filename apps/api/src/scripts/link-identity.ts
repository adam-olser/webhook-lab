import { loadConfig } from '@webhook-lab/core';
import pg from 'pg';
import { lookupGithubLogin } from '../github';
import { linkGithub } from './operator';

const USAGE = `usage: link-github <email-or-user-id> <github-numeric-id>
       link-github <email-or-user-id> --github-login <login>

Lets a GitHub account sign in as an existing user. The numeric id is what is trusted; a login is
looked up once. Never creates a user, and refuses an account linked to someone else.`;

const args = process.argv.slice(2);
const loginAt = args.indexOf('--github-login');
const login = loginAt === -1 ? undefined : args[loginAt + 1];
const positional = args.filter((a, i) => !a.startsWith('--') && i !== loginAt + 1);
const [ref, id] = positional;
if (ref === undefined || (id === undefined && login === undefined)) {
  process.stderr.write(`${USAGE}\n`);
  process.exit(2);
}

const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.DATABASE_URL });
const result = await linkGithub(pool, {
  ref,
  github: login === undefined ? { id: id ?? '' } : { login },
  lookup: lookupGithubLogin,
});
await pool.end();

const SAY = {
  no_such_user: 'No such user, and nothing was created. Check the email or id.',
  bad_github_id: 'That is not a GitHub numeric id (digits only, for example 583231).',
  login_not_found: 'GitHub does not know that login, or could not be reached.',
  linked_to_another_user:
    'That GitHub account is already linked to a different user. Nothing changed.',
} as const;
if (result.ok) {
  process.stdout.write(
    result.status === 'linked'
      ? `Linked GitHub account ${result.githubId} to user ${result.userId}.\n`
      : `GitHub account ${result.githubId} is already linked to this user.\n`,
  );
} else {
  process.stderr.write(`${SAY[result.reason]}\n`);
  process.exitCode = 1;
}

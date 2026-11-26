import { loadConfig } from '@webhook-lab/core';
import { migrate } from '../migrate';

/** One-off job, run before deploying api and worker (never on app boot). */
await migrate(loadConfig().DATABASE_URL);
process.stdout.write('migrations applied\n');

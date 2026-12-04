import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const CODE = "export const go = () => fetch('https://example.com');\n";

/** Rule 16 forbids a global fetch outside the worker's sender. Which files escape it? */
async function fetchIsFlagged(file: string): Promise<boolean> {
  const eslint = new ESLint({ cwd: root });
  const [result] = await eslint.lintText(CODE, { filePath: `${root}${file}` });
  return (result?.messages ?? []).some((m) => m.ruleId === 'no-restricted-globals');
}

describe('the outbound fetch exception (ADR 15)', () => {
  it('covers the GitHub client and nothing else in the api', async () => {
    expect(await fetchIsFlagged('apps/api/src/github.ts')).toBe(false);
    const flagged = await Promise.all(
      ['apps/api/src/app.ts', 'apps/api/src/auth.ts', 'apps/api/src/routes/auth.ts'].map(
        async (file) => [file, await fetchIsFlagged(file)],
      ),
    );
    expect(flagged.every(([, isFlagged]) => isFlagged === true)).toBe(true);
  }, 60_000);

  it('leaves the rest of the codebase as it was', async () => {
    expect(await fetchIsFlagged('apps/worker/src/worker.ts')).toBe(true);
    expect(await fetchIsFlagged('packages/core/src/index.ts')).toBe(true);
    expect(await fetchIsFlagged('apps/worker/src/http/sender.ts')).toBe(false);
  }, 60_000);
});

import { Secret } from '@webhook-lab/core';
import type { ExchangeResult, GithubPort, UserResult } from '../github';

/** GitHub as a test double. A code works once, as the real one does. */
export class FakeGithub implements GithubPort {
  readonly accounts = new Map<string, { id: string; login: string; createdAt: number }>();
  readonly used = new Set<string>();
  verifiers: string[] = [];
  failUser = false;
  /** An account of a given age; by default one made long before any test clock. */
  grant(code: string, id: string, createdAt = Date.parse('2015-01-01T00:00:00Z')): void {
    this.accounts.set(code, { id, login: 'octocat', createdAt });
  }
  exchangeCode(v: {
    code: string;
    verifier: string;
    redirectUri: string;
  }): Promise<ExchangeResult> {
    this.verifiers.push(v.verifier);
    if (this.used.has(v.code) || !this.accounts.has(v.code)) return Promise.resolve({ ok: false });
    this.used.add(v.code);
    return Promise.resolve({ ok: true, accessToken: new Secret(`gho_${v.code}`) });
  }
  fetchUser(token: Secret): Promise<UserResult> {
    const account = this.accounts.get(token.reveal().replace('gho_', ''));
    if (this.failUser || !account) return Promise.resolve({ ok: false });
    return Promise.resolve({ ok: true, ...account });
  }
}

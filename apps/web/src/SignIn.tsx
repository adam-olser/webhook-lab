import { Link } from './navigation';
import type { AuthConfig } from './auth';
import { Logo } from './ui';

export const LOGIN_NOTICE: Record<string, string> = {
  denied: 'That GitHub account is not allowed to sign in.',
  failed: 'Sign-in with GitHub did not complete. Try again.',
  new: 'That GitHub account is younger than 30 days, so it cannot sign up yet. Come back later.',
  full: 'There is no room for new accounts right now.',
  busy: 'Too many accounts were made from this address recently. Try again in an hour.',
};

/** What the server says it accepts decides what is offered: GitHub, a pasted key, or both. */
export function SignIn({
  config,
  notice,
  onKey,
}: {
  config: AuthConfig;
  notice?: string | undefined;
  onKey: (key: string) => void;
}) {
  return (
    <div className="login-split">
      <section className="login-brand">
        <div className="brand">
          <Logo size={36} />
          <span className="brand-name">Webhook Lab</span>
        </div>
        <div className="login-pitch">
          <h2>See every event and every attempt.</h2>
          <ul className="ticks">
            <li>Inspect payloads, headers and the response to each attempt</li>
            <li>Replay a delivery without touching the sender</li>
            <li>Manage sources, endpoints and signing secrets</li>
          </ul>
        </div>
      </section>
      <section className="login-form">
        <div className="login-box">
          <div>
            <h1>Sign in</h1>
            <p className="muted">
              {config.keyLogin && !config.github
                ? 'Paste an API key to open the dashboard.'
                : 'Sign in to open the dashboard.'}
            </p>
          </div>
          {notice !== undefined && (
            <div role="alert" className="banner warn">
              {notice}
            </div>
          )}
          {config.github && (
            <a className="btn primary wide" href="/api/v1/auth/github/login">
              Sign in with GitHub
            </a>
          )}
          {config.github && config.keyLogin && <p className="muted hint">or use an API key</p>}
          {config.keyLogin && (
            <form
              className="login-fields"
              onSubmit={(e) => {
                e.preventDefault();
                const v = new FormData(e.currentTarget).get('key');
                if (typeof v === 'string' && v.trim() !== '') onKey(v.trim());
              }}
            >
              <label htmlFor="api-key" className="label">
                API key
              </label>
              <input id="api-key" name="key" placeholder="whk_..." autoFocus={!config.github} />
              <span className="muted hint">
                Kept in this browser tab only. Closing the tab signs you out.
              </span>
              <button className="btn wide">Continue</button>
            </form>
          )}
          {!config.github && !config.keyLogin && (
            <p className="muted">Sign-in is not available. Ask the operator.</p>
          )}
          {config.keyLogin && (
            <div className="card item">
              <strong>Need a key?</strong>
              <p className="muted hint">
                Locally, <code>pnpm seed</code> prints one. On a server, create one with the
                create-key script (see docs/deploy.md). Keys are shown once and stored hashed.
              </p>
            </div>
          )}
          <Link href="/">← View the public showcase</Link>
        </div>
      </section>
    </div>
  );
}

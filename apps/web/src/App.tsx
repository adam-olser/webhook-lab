import { useEffect, useState } from 'react';
import { getKey, setKey } from './api';
import { Deliveries } from './Deliveries';
import { Endpoints } from './Endpoints';
import { Events } from './Events';
import { SignOutContext } from './session';
import { AdminShell, type Page } from './Shell';
import { Showcase } from './Showcase';
import { Sources } from './Sources';
import { Logo } from './ui';
import { StatsBar } from './StatsBar';

/** `#/admin` is the dashboard; anyone with a stored key lands there, everyone else sees the showcase. */
function useAdminRoute(hasKey: boolean): boolean {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const on = () => {
      setHash(window.location.hash);
    };
    window.addEventListener('hashchange', on);
    return () => {
      window.removeEventListener('hashchange', on);
    };
  }, []);
  if (hash === '#/admin') return true;
  if (hash === '#/showcase') return false;
  return hasKey;
}

export function App() {
  const [key, setKeyState] = useState(getKey());
  const admin = useAdminRoute(key !== '');
  const [tab, setTab] = useState<Page>('Events');
  const [status, setStatus] = useState<string | undefined>();

  if (!admin) return <Showcase />;

  if (key === '') {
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
              <p className="muted">Paste an API key to open the dashboard.</p>
            </div>
            <form
              className="login-fields"
              onSubmit={(e) => {
                e.preventDefault();
                const v = new FormData(e.currentTarget).get('key');
                if (typeof v === 'string' && v.trim() !== '') {
                  setKey(v.trim());
                  setKeyState(v.trim());
                }
              }}
            >
              <label htmlFor="api-key" className="label">
                API key
              </label>
              <input id="api-key" name="key" placeholder="whk_..." autoFocus />
              <span className="muted hint">
                Kept in this browser tab only. Closing the tab signs you out.
              </span>
              <button className="btn primary wide">Continue</button>
            </form>
            <div className="card item">
              <strong>Need a key?</strong>
              <p className="muted hint">
                Locally, <code>pnpm seed</code> prints one. On a server, create one with the
                create-key script (see docs/deploy.md). Keys are shown once and stored hashed.
              </p>
            </div>
            <a href="#/showcase">← View the public showcase</a>
          </div>
        </section>
      </div>
    );
  }

  const signOut = () => {
    setKey('');
    setKeyState('');
  };
  return (
    <SignOutContext.Provider value={signOut}>
      <AdminShell page={tab} onPage={setTab} onSignOut={signOut}>
        <StatsBar
          active={tab === 'Deliveries' ? status : undefined}
          onPick={(s) => {
            setStatus(s);
            setTab('Deliveries');
          }}
        />
        {tab === 'Events' && <Events />}
        {tab === 'Deliveries' && <Deliveries status={status} onStatus={setStatus} />}
        {tab === 'Sources' && <Sources />}
        {tab === 'Endpoints' && <Endpoints />}
      </AdminShell>
    </SignOutContext.Provider>
  );
}

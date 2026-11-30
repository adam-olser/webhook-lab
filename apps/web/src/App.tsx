import { useEffect, useState } from 'react';
import { getKey, setKey } from './api';
import { Deliveries } from './Deliveries';
import { Endpoints } from './Endpoints';
import { Events } from './Events';
import { Showcase } from './Showcase';
import { Sources } from './Sources';
import { Logo } from './ui';
import { StatsBar } from './StatsBar';

const TABS = ['Events', 'Deliveries', 'Sources', 'Endpoints'] as const;
type Tab = (typeof TABS)[number];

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
  const [tab, setTab] = useState<Tab>('Events');
  const [status, setStatus] = useState<string | undefined>();

  if (!admin) return <Showcase />;

  if (key === '') {
    return (
      <div className="wrap login">
        <div className="card item">
          <div className="brand">
            <Logo size={40} />
            <h1>Webhook Lab</h1>
          </div>
          <p className="muted">
            Paste an API key. <code>pnpm seed</code> prints one.
          </p>
          <form
            className="row-flex"
            onSubmit={(e) => {
              e.preventDefault();
              const v = new FormData(e.currentTarget).get('key');
              if (typeof v === 'string' && v.trim() !== '') {
                setKey(v.trim());
                setKeyState(v.trim());
              }
            }}
          >
            <input name="key" placeholder="whk_..." className="grow" autoFocus />
            <button className="btn primary">Continue</button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="wrap">
      <header className="top">
        <div className="brand">
          <Logo />
          <h1>
            Webhook Lab <small>refreshes every 3 s</small>
          </h1>
        </div>
        <div className="row-flex">
          <span className="live">
            <span className="dot" /> live
          </span>
          <a className="btn small" href="#/showcase">
            Public page
          </a>
          <button
            className="btn small"
            onClick={() => {
              setKey('');
              setKeyState('');
            }}
          >
            Sign out
          </button>
        </div>
      </header>
      <StatsBar
        active={tab === 'Deliveries' ? status : undefined}
        onPick={(s) => {
          setStatus(s);
          setTab('Deliveries');
        }}
      />
      <nav className="tabs">
        {TABS.map((t) => (
          <button
            key={t}
            className={t === tab ? 'on' : ''}
            onClick={() => {
              setTab(t);
            }}
          >
            {t}
          </button>
        ))}
      </nav>
      {tab === 'Events' && <Events />}
      {tab === 'Deliveries' && <Deliveries status={status} onStatus={setStatus} />}
      {tab === 'Sources' && <Sources />}
      {tab === 'Endpoints' && <Endpoints />}
    </div>
  );
}

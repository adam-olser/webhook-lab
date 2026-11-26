import { useState } from 'react';
import { getKey, setKey } from './api';
import { Deliveries } from './Deliveries';
import { Endpoints } from './Endpoints';
import { Events } from './Events';
import { Sources } from './Sources';
import { StatsBar } from './StatsBar';

const TABS = ['Events', 'Deliveries', 'Sources', 'Endpoints'] as const;
type Tab = (typeof TABS)[number];

export function App() {
  const [key, setKeyState] = useState(getKey());
  const [tab, setTab] = useState<Tab>('Events');
  const [status, setStatus] = useState<string | undefined>();

  if (key === '') {
    return (
      <div className="wrap" style={{ maxWidth: 480, paddingTop: 80 }}>
        <div className="card item">
          <h1>Webhook Lab</h1>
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
        <h1>
          Webhook Lab <small>refreshes every 3 s</small>
        </h1>
        <div className="row-flex">
          <span className="live">
            <span className="dot" /> live
          </span>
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

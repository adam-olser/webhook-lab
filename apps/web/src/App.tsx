import { useState } from 'react';
import { getKey, setKey } from './api';
import { Endpoints } from './Endpoints';
import { Events } from './Events';
import { Sources } from './Sources';
import { StatsBar } from './StatsBar';

const TABS = ['Events', 'Sources', 'Endpoints'] as const;
type Tab = (typeof TABS)[number];

export function App() {
  const [key, setKeyState] = useState(getKey());
  const [tab, setTab] = useState<Tab>('Events');

  if (key === '') {
    return (
      <main style={{ maxWidth: 520, margin: '4rem auto', fontFamily: 'system-ui' }}>
        <h1>Webhook Lab</h1>
        <p>
          Paste an API key (<code>pnpm seed</code> prints one).
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const v = new FormData(e.currentTarget).get('key');
            if (typeof v === 'string' && v.trim() !== '') {
              setKey(v.trim());
              setKeyState(v.trim());
            }
          }}
        >
          <input name="key" placeholder="whk_..." style={{ width: '100%', padding: 8 }} />
          <button style={{ marginTop: 8 }}>Continue</button>
        </form>
      </main>
    );
  }

  return (
    <main
      style={{ maxWidth: 1000, margin: '1.5rem auto', fontFamily: 'system-ui', padding: '0 1rem' }}
    >
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 style={{ margin: 0 }}>Webhook Lab</h1>
        <button
          onClick={() => {
            setKey('');
            setKeyState('');
          }}
        >
          Sign out
        </button>
      </header>
      <StatsBar />
      <nav style={{ display: 'flex', gap: 8, margin: '1rem 0' }}>
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => {
              setTab(t);
            }}
            style={{ fontWeight: t === tab ? 700 : 400 }}
          >
            {t}
          </button>
        ))}
      </nav>
      {tab === 'Events' && <Events />}
      {tab === 'Sources' && <Sources />}
      {tab === 'Endpoints' && <Endpoints />}
    </main>
  );
}

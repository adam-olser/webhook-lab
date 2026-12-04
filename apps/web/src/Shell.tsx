import type { ReactNode } from 'react';
import { Logo } from './ui';

const PAGES = ['Events', 'Deliveries', 'Sources', 'Endpoints', 'Access'] as const;
export type Page = (typeof PAGES)[number];

const ABOUT: Record<Page, string> = {
  Events: 'Everything your sources have received, newest first.',
  Deliveries:
    'One row per event and endpoint. Click a row for its attempts. Finished deliveries can be replayed.',
  Sources:
    'A source is one ingest URL: name it after whatever sends the webhooks. Subscribe endpoints to it on the Endpoints page.',
  Endpoints:
    'An endpoint is a URL of yours that should receive events. Only public URLs are accepted. Endpoint names are public.',
  Access: 'Where you are signed in, and the API keys that scripts use.',
};

const ICON: Record<Page, string> = {
  Events: 'M3 12h4l3-8 4 16 3-8h4',
  Deliveries: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
  Sources: 'M12 3v12M7 10l5 5 5-5M4 21h16',
  Endpoints: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  Access:
    'M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4',
};

/** Left rail on wide screens, a top bar on narrow ones. One page title and one line about it. */
export function AdminShell({
  page,
  onPage,
  onSignOut,
  account,
  children,
}: {
  page: Page;
  onPage: (p: Page) => void;
  onSignOut: () => void;
  /** Who is signed in, when the server told us. */
  account?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="shell">
      <nav className="rail" aria-label="Main">
        <div className="brand">
          <Logo size={32} />
          <span className="brand-name">Webhook Lab</span>
        </div>
        <div className="rail-nav">
          {PAGES.map((p) => (
            <button
              key={p}
              className="rail-item"
              aria-current={p === page ? 'page' : undefined}
              onClick={() => {
                onPage(p);
              }}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d={ICON[p]} />
              </svg>
              {p}
            </button>
          ))}
        </div>
        <div className="rail-foot">
          {account !== undefined && <span className="muted hint">{account}</span>}
          <span className="live">
            <span className="dot" /> Live, every 3 s
          </span>
          <div className="row-flex">
            <a className="btn small" href="#/showcase">
              Public page
            </a>
            <button className="btn small" onClick={onSignOut}>
              Sign out
            </button>
          </div>
        </div>
      </nav>
      <main className="page">
        <header className="page-head">
          <h1>{page}</h1>
          <p className="muted">{ABOUT[page]}</p>
        </header>
        {children}
      </main>
    </div>
  );
}

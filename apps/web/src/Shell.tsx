import { useState, type ReactNode } from 'react';
import { Link, useSearch } from './navigation';
import { PAGES, routeHref, type Page } from './router';
import { parseDeliveries, writeRange } from './url-state';
import { Logo } from './ui';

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

/** The profile picture, or the first letter of who is signed in when there is none or it fails. */
function Avatar({ name, src }: { name: string; src: string | undefined }) {
  const [failed, setFailed] = useState(false);
  return src !== undefined && !failed ? (
    <img
      className="avatar"
      src={src}
      alt={name}
      width={28}
      height={28}
      referrerPolicy="no-referrer"
      onError={() => {
        setFailed(true);
      }}
    />
  ) : (
    <span className="avatar" aria-hidden="true">
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

/**
 * A rail of pages on the left and, above the page, a bar that stays put while the page scrolls:
 * what is live, the public links, who you are and sign out. One page title and one line about it.
 */
export function AdminShell({
  page,
  onSignOut,
  account,
  avatarUrl,
  children,
}: {
  page: Page;
  onSignOut: () => void;
  /** Who is signed in, when the server told us. */
  account?: string | undefined;
  /** Their profile picture, when they signed in with GitHub. */
  avatarUrl?: string | undefined;
  children: ReactNode;
}) {
  // The time range follows you between Events and Deliveries, which both read it.
  const search = useSearch();
  const carry =
    page === 'Events' || page === 'Deliveries' ? writeRange(parseDeliveries(search).view) : '';
  return (
    <div className="shell">
      <nav className="rail" aria-label="Main">
        <div className="brand">
          <Logo size={32} />
          <span className="brand-name">Webhook Lab</span>
        </div>
        <div className="rail-nav">
          {PAGES.map((p) => (
            <Link
              key={p}
              className="rail-item"
              href={`${routeHref({ name: 'app', page: p })}${p === 'Events' || p === 'Deliveries' ? carry : ''}`}
              current={p === page}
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
            </Link>
          ))}
        </div>
      </nav>
      <div className="main-col">
        <header className="topbar">
          <span className="live">
            <span className="dot" /> Live, every 3 s
          </span>
          <span className="grow" />
          <Link className="topbar-link" href="/">
            Public page
          </Link>
          {/* A page of its own, built apart from the app: a real page load, not a route. */}
          <a className="topbar-link" href="/docs">
            Docs
          </a>
          {account !== undefined && (
            <span className="account">
              <Avatar name={account} src={avatarUrl} />
              <span className="account-name">{account}</span>
            </span>
          )}
          <button className="btn small" onClick={onSignOut}>
            Sign out
          </button>
        </header>
        <main className="page">
          <div className="page-head">
            <h1>{page}</h1>
            <p className="muted">{ABOUT[page]}</p>
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}

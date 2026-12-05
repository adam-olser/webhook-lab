import { useQueryClient } from '@tanstack/react-query';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { ApiError, getKey } from './api';
import { DELIVERY_STATUSES } from './explorer-model';
import { relativeTime, subscribeToClock } from './relative-time';
import { useSignOut } from './session';

export const STATUSES = DELIVERY_STATUSES;

/** A shape per status, so colour is never the only signal. Sized and coloured by its parent. */
export function StatusGlyph({ status }: { status: string }) {
  return (
    <svg className="glyph" width="13" height="13" viewBox="0 0 14 14" aria-hidden="true">
      {status === 'succeeded' ? (
        <>
          <circle cx="7" cy="7" r="7" fill="currentColor" />
          <path
            d="M4 7.2l2 2L10 5"
            stroke="var(--glyph-ink)"
            strokeWidth="1.6"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : status === 'failed' ? (
        <>
          <path
            d="M7 1l6.5 11.5h-13z"
            fill="currentColor"
            stroke="currentColor"
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <path
            d="M7 5.6v3M7 10.3v.1"
            stroke="var(--glyph-ink)"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </>
      ) : status === 'pending' ? (
        <circle cx="7" cy="7" r="5.6" fill="none" stroke="currentColor" strokeWidth="1.6" />
      ) : status === 'processing' ? (
        <>
          <circle
            cx="7"
            cy="7"
            r="5.6"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.3"
            strokeWidth="1.6"
          />
          <path
            d="M7 1.4a5.6 5.6 0 0 1 5.6 5.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </>
      ) : status === 'recovered' ? (
        <>
          <circle cx="7" cy="7" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path
            d="M4.2 7a2.8 2.8 0 0 1 4.9-1.8M9.8 7a2.8 2.8 0 0 1-4.9 1.8"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M9.4 3.4v2h-2M4.6 10.6v-2h2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : status === 'cancelled' ? (
        <>
          <circle cx="7" cy="7" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M4.6 7h4.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </>
      ) : (
        <circle cx="7" cy="7" r="3" fill="currentColor" />
      )}
    </svg>
  );
}

/** What became of an event. Delivered is the success look, retrying the in-flight look. */
const RESULT_LOOK = {
  delivered: 'succeeded',
  recovered: 'recovered',
  pending: 'processing',
  failed: 'failed',
  cancelled: 'cancelled',
  none: 'idle',
} as const;

export function ResultBadge({
  result,
  children,
}: {
  result: keyof typeof RESULT_LOOK;
  children: ReactNode;
}) {
  const look = RESULT_LOOK[result];
  return (
    <span className={`badge ${look}`}>
      <StatusGlyph status={look} />
      {children}
    </span>
  );
}

export function Badge({ status }: { status: string }) {
  return (
    <span className={`badge ${status}`}>
      <StatusGlyph status={status} />
      {status}
    </span>
  );
}

/** "5s ago" / "in 2m". Re-renders only when its own text changes (see relative-time.ts). */
export function Rel({ iso }: { iso: string | null }) {
  const text = useSyncExternalStore(subscribeToClock, () =>
    iso === null ? '-' : relativeTime(iso, Date.now()),
  );
  if (iso === null) return <span className="muted">-</span>;
  return <span title={new Date(iso).toLocaleString()}>{text}</span>;
}

export function Copy({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn small"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => {
            setDone(false);
          }, 1200);
        });
      }}
    >
      {done ? 'Copied' : label}
    </button>
  );
}

/** A failed load. A rejected key is not an outage, so it gets its own words and a way out. */
export function LoadError({ error, what }: { error: unknown; what: string }) {
  const signOut = useSignOut();
  const client = useQueryClient();
  if (error instanceof ApiError && error.status === 401) {
    const viaKey = getKey() !== '';
    return (
      <div role="alert" className="banner warn">
        <strong>{viaKey ? 'That key was not accepted' : 'You were signed out'}</strong>
        <span>
          {viaKey
            ? 'It may have been revoked. Sign in again with a current key.'
            : 'Your session ended. Sign in again to continue.'}
        </span>
        <button className="btn small" onClick={signOut}>
          Sign in again
        </button>
      </div>
    );
  }
  return (
    <div role="alert" className="banner err">
      <span>Could not load {what}. Is the API running?</span>
      <button
        className="btn small"
        onClick={() => {
          void client.invalidateQueries();
        }}
      >
        Retry
      </button>
    </div>
  );
}

// A string (a key when a colon follows it), true/false, null, or a number. Strings are matched
// whole first, so nothing inside one is mistaken for another token.
const JSON_TOKEN =
  /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false)\b|\b(null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;

/** Pretty-printed JSON with the token kinds coloured. The text is exactly JSON.stringify's. */
export function Json({ value }: { value: unknown }) {
  const text = JSON.stringify(value, null, 2);
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(JSON_TOKEN)) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const [, string, colon, bool, nul] = m;
    const kind =
      string !== undefined
        ? colon !== undefined
          ? 'j-key'
          : 'j-str'
        : bool !== undefined
          ? 'j-bool'
          : nul !== undefined
            ? 'j-null'
            : 'j-num';
    parts.push(
      <span key={m.index} className={kind}>
        {string ?? m[0]}
      </span>,
    );
    if (colon !== undefined) parts.push(colon);
    last = m.index + m[0].length;
  }
  parts.push(text.slice(last));
  return <pre>{parts}</pre>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export const short = (id: string): string => id.slice(0, 8);

/** Share of finished deliveries (succeeded + failed) that succeeded; null until one has finished. */
export function successRate(d: Record<string, number>): number | null {
  const ok = d.succeeded ?? 0;
  const done = ok + (d.failed ?? 0);
  return done === 0 ? null : Math.round((ok / done) * 100);
}

export function Logo({ size = 28 }: { size?: number }) {
  return <img src="/favicon.svg" width={size} height={size} alt="" className="logo" />;
}

export function Skeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="card skeleton" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="bar" style={{ width: `${String(92 - ((i * 13) % 40))}%` }} />
      ))}
    </div>
  );
}

const STEPS = [
  [
    'Create a source',
    'Sources tab. Each source gets its own ingest URL to give to Stripe, GitHub or your code.',
  ],
  ['Create an endpoint', 'Endpoints tab. This is where events are delivered, signed and retried.'],
  ['Send a test event', 'POST JSON to the ingest URL, or run pnpm traffic to fill the dashboard.'],
] as const;

export function GettingStarted() {
  return (
    <div className="card onboarding">
      <h2>Nothing received yet</h2>
      <p className="muted">Three steps to your first delivery:</p>
      <ol>
        {STEPS.map(([title, text]) => (
          <li key={title}>
            <strong>{title}</strong>
            <span className="muted">{text}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

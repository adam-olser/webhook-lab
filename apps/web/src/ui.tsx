import { useEffect, useState, type ReactNode } from 'react';

export const STATUSES = ['pending', 'processing', 'succeeded', 'failed', 'cancelled'] as const;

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

export function Badge({ status }: { status: string }) {
  return (
    <span className={`badge ${status}`}>
      <StatusGlyph status={status} />
      {status}
    </span>
  );
}

/** "5s ago" / "in 2m", refreshed every second so the dashboard feels live. */
export function Rel({ iso }: { iso: string | null }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => {
      tick((n) => n + 1);
    }, 1000);
    return () => {
      clearInterval(t);
    };
  }, []);
  if (iso === null) return <span className="muted">-</span>;
  const s = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
  const a = Math.abs(s);
  const text =
    a < 60
      ? `${String(a)}s`
      : a < 3600
        ? `${String(Math.floor(a / 60))}m ${String(a % 60)}s`
        : `${String(Math.floor(a / 3600))}h ${String(Math.floor((a % 3600) / 60))}m`;
  return (
    <span title={new Date(iso).toLocaleString()}>{s >= 0 ? `in ${text}` : `${text} ago`}</span>
  );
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

export function Json({ value }: { value: unknown }) {
  return <pre>{JSON.stringify(value, null, 2)}</pre>;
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

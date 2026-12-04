import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { relativeTime, subscribeToClock } from './relative-time';

export const STATUSES = ['pending', 'processing', 'succeeded', 'failed', 'cancelled'] as const;

export function Badge({ status }: { status: string }) {
  return <span className={`badge ${status}`}>{status}</span>;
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

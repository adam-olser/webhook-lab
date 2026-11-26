import { useEffect, useState, type ReactNode } from 'react';

export const STATUSES = ['pending', 'processing', 'succeeded', 'failed', 'cancelled'] as const;

export function Badge({ status }: { status: string }) {
  return <span className={`badge ${status}`}>{status}</span>;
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

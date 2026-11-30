import { useQuery } from '@tanstack/react-query';
import { api, stats } from './api';
import { STATUSES, successRate } from './ui';

export function StatsBar({
  active,
  onPick,
}: {
  active: string | undefined;
  onPick: (s: string) => void;
}) {
  const q = useQuery({ queryKey: ['stats'], queryFn: () => api(stats, 'GET', '/stats') });
  const d = q.data?.deliveries ?? {};
  const rate = successRate(d);
  const total = STATUSES.reduce((n, s) => n + (d[s] ?? 0), 0);
  return (
    <>
      <div className="summary card">
        <div>
          <div className="l">Success rate</div>
          <div className="big">{rate === null ? '-' : `${String(rate)}%`}</div>
        </div>
        <div className="grow">
          <div className="l">{total} deliveries</div>
          <div className="dist" role="img" aria-label="Delivery status distribution">
            {STATUSES.map((s) => (
              <span key={s} className={`seg ${s}`} style={{ flexGrow: d[s] ?? 0 }} />
            ))}
          </div>
        </div>
      </div>
      <div className="stats">
        {STATUSES.map((s) => (
          <button
            key={s}
            className={`card stat ${s} ${active === s ? 'active' : ''}`}
            onClick={() => {
              onPick(s);
            }}
          >
            <div className="n">{d[s] ?? 0}</div>
            <div className="l">{s}</div>
          </button>
        ))}
      </div>
    </>
  );
}

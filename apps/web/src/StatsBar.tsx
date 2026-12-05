import { useQuery } from '@tanstack/react-query';
import { api, stats } from './api';
import type { DeliveryStatus } from './explorer-model';
import { StatusGlyph, STATUSES, successRate } from './ui';

const nf = new Intl.NumberFormat('en-US');

export function StatsBar({
  active,
  onPick,
}: {
  active: DeliveryStatus | undefined;
  onPick: (s: DeliveryStatus | undefined) => void;
}) {
  const q = useQuery({ queryKey: ['stats'], queryFn: () => api(stats, 'GET', '/stats') });
  const d = q.data?.deliveries ?? {};
  const rate = successRate(d);
  const total = STATUSES.reduce((n, s) => n + (d[s] ?? 0), 0);
  return (
    <section className="card summary">
      <div>
        <div className="l">Success rate</div>
        <div className="big">{rate === null ? '-' : `${String(rate)}%`}</div>
      </div>
      <div className="grow">
        <div className="l">{nf.format(total)} deliveries</div>
        <div className="dist" role="img" aria-label="Delivery status distribution">
          {STATUSES.map((s) => (
            <span key={s} className={`seg ${s}`} style={{ flexGrow: d[s] ?? 0 }} />
          ))}
        </div>
      </div>
      <div className="stat-buttons" role="group" aria-label="Filter deliveries by status">
        {STATUSES.map((s) => (
          <button
            key={s}
            className={`stat-btn ${s}`}
            aria-pressed={active === s}
            onClick={() => {
              onPick(active === s ? undefined : s);
            }}
          >
            <StatusGlyph status={s} />
            <b className="mono">{nf.format(d[s] ?? 0)}</b> {s}
          </button>
        ))}
      </div>
    </section>
  );
}

import { useQuery } from '@tanstack/react-query';
import { api, stats } from './api';
import { STATUSES } from './ui';

export function StatsBar({
  active,
  onPick,
}: {
  active: string | undefined;
  onPick: (s: string) => void;
}) {
  const q = useQuery({ queryKey: ['stats'], queryFn: () => api(stats, 'GET', '/stats') });
  const d = q.data?.deliveries ?? {};
  return (
    <div className="stats">
      {STATUSES.map((s) => (
        <button
          key={s}
          className={`card stat ${active === s ? 'active' : ''}`}
          onClick={() => {
            onPick(s);
          }}
        >
          <div className="n">{d[s] ?? 0}</div>
          <div className="l">{s}</div>
        </button>
      ))}
    </div>
  );
}

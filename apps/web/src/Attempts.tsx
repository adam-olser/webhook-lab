import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api, attempt, type Delivery } from './api';
import { formatMs, timelineSteps } from './timeline';
import { Rel, Skeleton } from './ui';

const attempts = z.object({ items: z.array(attempt) });

/** One delivery as a vertical timeline: queued, each attempt with its backoff gap, the outcome. */
export function Attempts({ delivery }: { delivery: Delivery }) {
  const q = useQuery({
    queryKey: ['attempts', delivery.id],
    queryFn: () => api(attempts, 'GET', `/deliveries/${delivery.id}/attempts`),
  });
  if (q.isPending) return <Skeleton rows={2} />;
  if (q.isError) return <div className="banner err">Could not load attempts.</div>;
  return (
    <ol className="timeline">
      {timelineSteps(delivery, q.data.items).map((s) => (
        <li key={s.key} className={s.tone}>
          <div className="row-flex">
            <strong>{s.title}</strong>
            {s.durationMs !== null && <span className="muted">{formatMs(s.durationMs)}</span>}
            <span className="grow" />
            {s.afterMs !== null && s.afterMs > 0 && (
              <span className="muted">+{formatMs(s.afterMs)}</span>
            )}
            <span className="muted">
              <Rel iso={s.at} />
            </span>
          </div>
          {s.detail !== null && <div className="mono muted detail-line">{s.detail}</div>}
        </li>
      ))}
    </ol>
  );
}

import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api, attempt } from './api';
import { Skeleton } from './ui';

const attempts = z.object({ items: z.array(attempt) });

export function Attempts({ deliveryId }: { deliveryId: string }) {
  const q = useQuery({
    queryKey: ['attempts', deliveryId],
    queryFn: () => api(attempts, 'GET', `/deliveries/${deliveryId}/attempts`),
  });
  if (q.isPending) return <Skeleton rows={2} />;
  if (q.data?.items.length === 0) return <p className="muted">No attempts yet.</p>;
  return (
    <table className="card">
      <thead>
        <tr>
          <th>#</th>
          <th>Trigger</th>
          <th>Result</th>
          <th>Duration</th>
          <th>Response / error</th>
        </tr>
      </thead>
      <tbody>
        {q.data?.items.map((a) => {
          const ok = a.responseStatus !== null && a.responseStatus < 300;
          return (
            <tr key={a.attemptNumber}>
              <td>{a.attemptNumber}</td>
              <td>{a.trigger}</td>
              <td>
                <span className={`badge ${ok ? 'succeeded' : 'err'}`}>
                  {a.responseStatus ?? a.errorCategory ?? '?'}
                </span>
              </td>
              <td>{a.durationMs === null ? '-' : `${String(a.durationMs)} ms`}</td>
              <td className="mono muted">{a.errorMessage ?? a.responseBodyExcerpt ?? ''}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

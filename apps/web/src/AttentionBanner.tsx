import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from './api';
import { Link } from './navigation';

const attention = z.object({
  endpoints: z.array(
    z.object({ id: z.string(), name: z.string(), reason: z.enum(['disabled', 'failing']) }),
  ),
});

const SAID = {
  disabled: 'the service turned the endpoint off.',
  failing: 'deliveries keep failing: three or more failed in the last day and none succeeded.',
} as const;

/** A note above the pages when an endpoint stopped receiving. Quiet when there is nothing, or no answer. */
export function AttentionBanner() {
  const q = useQuery({
    queryKey: ['attention'],
    queryFn: () => api(attention, 'GET', '/account/attention'),
    refetchInterval: 60_000,
  });
  const endpoints = q.data?.endpoints ?? [];
  if (endpoints.length === 0) return null;
  return (
    <div className="card" role="status">
      <ul>
        {endpoints.map((e) => (
          <li key={e.id}>
            <strong>{e.name}</strong>: {SAID[e.reason]}
          </li>
        ))}
      </ul>
      <Link className="btn small" href="/endpoints">
        Open endpoints
      </Link>
    </div>
  );
}

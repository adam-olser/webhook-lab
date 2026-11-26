import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import { api, attempt, delivery, event, page } from './api';

const eventPage = page(event);
const deliveryPage = page(delivery);
const attempts = z.object({ items: z.array(attempt) });

function Attempts({ deliveryId }: { deliveryId: string }) {
  const q = useQuery({
    queryKey: ['attempts', deliveryId],
    queryFn: () => api(attempts, 'GET', `/deliveries/${deliveryId}/attempts`),
  });
  return (
    <table style={{ marginLeft: 24, fontSize: 13 }}>
      <tbody>
        {q.data?.items.map((a) => (
          <tr key={a.attemptNumber}>
            <td>#{a.attemptNumber}</td>
            <td>{a.trigger}</td>
            <td>{a.responseStatus ?? a.errorCategory ?? '-'}</td>
            <td>{a.durationMs ?? '-'} ms</td>
            <td>{a.errorMessage ?? a.responseBodyExcerpt?.slice(0, 60) ?? ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Deliveries({ eventId }: { eventId: string }) {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: ['deliveries', eventId],
    queryFn: () => api(deliveryPage, 'GET', `/events/${eventId}/deliveries`),
  });
  const replay = useMutation({
    mutationFn: (id: string) => api(delivery, 'POST', `/deliveries/${id}/replay`),
    onSuccess: () => client.invalidateQueries(),
  });
  return (
    <div style={{ marginLeft: 16 }}>
      {q.data?.items.length === 0 && <em>No deliveries (no matching subscription).</em>}
      {q.data?.items.map((d) => (
        <div key={d.id} style={{ margin: '6px 0' }}>
          <strong>{d.status}</strong> · attempts {d.attemptCount}/{d.attemptLimit}
          {d.nextAttemptAt !== null && (
            <> · next {new Date(d.nextAttemptAt).toLocaleTimeString()}</>
          )}
          {d.lastError !== null && <> · {d.lastError}</>}{' '}
          {['succeeded', 'failed', 'cancelled'].includes(d.status) && (
            <button
              onClick={() => {
                replay.mutate(d.id);
              }}
            >
              Replay
            </button>
          )}
          <Attempts deliveryId={d.id} />
        </div>
      ))}
      {replay.isError && <p style={{ color: 'crimson' }}>{replay.error.message}</p>}
    </div>
  );
}

export function Events() {
  const [open, setOpen] = useState<string | undefined>();
  const q = useInfiniteQuery({
    queryKey: ['events'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api(eventPage, 'GET', `/events?limit=20${pageParam ? `&cursor=${pageParam}` : ''}`),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const events = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section>
      {events.length === 0 && <p>No events yet. POST to an ingest URL (see the Sources tab).</p>}
      {events.map((e) => (
        <div key={e.id} style={{ borderBottom: '1px solid #ddd', padding: '6px 0' }}>
          <button
            onClick={() => {
              setOpen(open === e.id ? undefined : e.id);
            }}
          >
            {open === e.id ? '▾' : '▸'}
          </button>{' '}
          <code>{e.id.slice(0, 8)}</code> · {e.eventType ?? <em>no type</em>} ·{' '}
          {new Date(e.receivedAt).toLocaleString()}
          {open === e.id && <Deliveries eventId={e.id} />}
        </div>
      ))}
      {q.hasNextPage && <button onClick={() => void q.fetchNextPage()}>Load more</button>}
    </section>
  );
}

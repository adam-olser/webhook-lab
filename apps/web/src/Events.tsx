import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, event, page } from './api';
import { EventDrawer } from './EventDrawer';
import { GettingStarted, Rel, short, Skeleton } from './ui';

const eventPage = page(event);

export function Events() {
  const [open, setOpen] = useState<string | undefined>();
  const q = useInfiniteQuery({
    queryKey: ['events'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api(eventPage, 'GET', `/events?limit=30${pageParam ? `&cursor=${pageParam}` : ''}`),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const events = q.data?.pages.flatMap((p) => p.items) ?? [];
  if (q.isError)
    return <div className="banner err">Could not load events. Is the API running?</div>;
  if (q.isPending) return <Skeleton />;
  if (events.length === 0) return <GettingStarted />;
  return (
    <section>
      <table className="card">
        <thead>
          <tr>
            <th>Type</th>
            <th>Event</th>
            <th>Received</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr
              key={e.id}
              className={`row ${open === e.id ? 'selected' : ''}`}
              tabIndex={0}
              onClick={() => {
                setOpen(e.id);
              }}
              onKeyDown={(k) => {
                if (k.key === 'Enter') setOpen(e.id);
              }}
            >
              <td>{e.eventType ?? <span className="muted">no type</span>}</td>
              <td className="mono">{short(e.id)}</td>
              <td>
                <Rel iso={e.receivedAt} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {q.hasNextPage && (
        <p>
          <button className="btn" onClick={() => void q.fetchNextPage()}>
            Load more
          </button>
        </p>
      )}
      {open !== undefined && (
        <EventDrawer
          id={open}
          onClose={() => {
            setOpen(undefined);
          }}
        />
      )}
    </section>
  );
}

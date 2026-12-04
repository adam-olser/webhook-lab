import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, event, page } from './api';
import { EventPane } from './EventPane';
import { useSources } from './lookups';
import { Empty, GettingStarted, Rel, short, Skeleton } from './ui';

const eventPage = page(event);

export function Events() {
  const [open, setOpen] = useState<string | undefined>();
  const [sourceId, setSourceId] = useState('');
  const sources = useSources();
  const q = useInfiniteQuery({
    queryKey: ['events', sourceId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api(
        eventPage,
        'GET',
        `/events?limit=30${sourceId ? `&sourceId=${sourceId}` : ''}${pageParam ? `&cursor=${pageParam}` : ''}`,
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const events = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="split">
      <section className="split-main">
        <div className="toolbar">
          <label htmlFor="source-filter" className="muted">
            Source
          </label>
          <select
            id="source-filter"
            value={sourceId}
            onChange={(e) => {
              setSourceId(e.target.value);
              setOpen(undefined);
            }}
          >
            <option value="">All sources</option>
            {sources.items.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        {q.isError ? (
          <div className="banner err">Could not load events. Is the API running?</div>
        ) : q.isPending ? (
          <Skeleton />
        ) : events.length === 0 ? (
          sourceId === '' ? (
            <GettingStarted />
          ) : (
            <Empty>No events from this source yet.</Empty>
          )
        ) : (
          <table className="card">
            <thead>
              <tr>
                <th>Type</th>
                <th>Event</th>
                <th>Source</th>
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
                  <td className="mono">{e.eventType ?? <span className="muted">no type</span>}</td>
                  <td className="mono muted">{short(e.id)}</td>
                  <td className="muted">{sources.names.get(e.sourceId) ?? short(e.sourceId)}</td>
                  <td className="muted">
                    <Rel iso={e.receivedAt} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {q.hasNextPage && (
          <p>
            <button className="btn" onClick={() => void q.fetchNextPage()}>
              Load more
            </button>
          </p>
        )}
      </section>
      {open !== undefined && (
        <EventPane
          id={open}
          onClose={() => {
            setOpen(undefined);
          }}
        />
      )}
    </div>
  );
}

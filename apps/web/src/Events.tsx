import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { api, delivery, event, eventDetail, page } from './api';
import { DeliveryTable, useEndpointNames } from './Deliveries';
import { GettingStarted, Json, Rel, short, Skeleton } from './ui';

const eventPage = page(event);
const deliveryPage = page(delivery);

function EventDetail({ id }: { id: string }) {
  const names = useEndpointNames();
  const detail = useQuery({
    queryKey: ['event', id],
    queryFn: () => api(eventDetail, 'GET', `/events/${id}`),
  });
  const deliveries = useQuery({
    queryKey: ['event-deliveries', id],
    queryFn: () => api(deliveryPage, 'GET', `/events/${id}/deliveries`),
  });
  return (
    <div className="detail">
      <div className="cols">
        <div>
          <div className="muted" style={{ marginBottom: 4 }}>
            Payload
          </div>
          <Json value={detail.data?.payload ?? '(not JSON, raw body stored)'} />
        </div>
        <div>
          <div className="muted" style={{ marginBottom: 4 }}>
            Stored headers
          </div>
          <Json value={detail.data?.headers ?? {}} />
        </div>
      </div>
      <div className="muted" style={{ margin: '12px 0 4px' }}>
        Deliveries
        {detail.data?.externalEventId != null && (
          <>
            {' '}
            · external id <code>{detail.data.externalEventId}</code>
          </>
        )}
      </div>
      {deliveries.data?.items.length === 0 ? (
        <p className="muted">No deliveries: no subscription matched this event type.</p>
      ) : (
        <DeliveryTable rows={deliveries.data?.items ?? []} names={names} />
      )}
    </div>
  );
}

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
            <Fragment key={e.id}>
              <tr
                className="row"
                onClick={() => {
                  setOpen(open === e.id ? undefined : e.id);
                }}
              >
                <td>{e.eventType ?? <span className="muted">no type</span>}</td>
                <td className="mono">{short(e.id)}</td>
                <td>
                  <Rel iso={e.receivedAt} />
                </td>
              </tr>
              {open === e.id && (
                <tr>
                  <td colSpan={3} style={{ padding: 0 }}>
                    <EventDetail id={e.id} />
                  </td>
                </tr>
              )}
            </Fragment>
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
    </section>
  );
}

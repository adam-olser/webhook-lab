import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api, delivery, eventDetail, page } from './api';
import { Attempts } from './Attempts';
import { useEndpointNames, useReplay } from './Deliveries';
import { Badge, Copy, Json, Rel, short, Skeleton } from './ui';

const deliveryPage = page(delivery);

/** Side panel for one event: what arrived, and what happened to each delivery it fanned out to. */
export function EventDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const names = useEndpointNames();
  const replay = useReplay();
  const detail = useQuery({
    queryKey: ['event', id],
    queryFn: () => api(eventDetail, 'GET', `/events/${id}`),
  });
  const deliveries = useQuery({
    queryKey: ['event-deliveries', id],
    queryFn: () => api(deliveryPage, 'GET', `/events/${id}/deliveries`),
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const d = detail.data;
  return (
    <>
      <div className="backdrop" onClick={onClose} aria-hidden="true" />
      <aside className="drawer" aria-label="Event detail">
        <header className="row-flex">
          <h2 className="grow">{d ? (d.eventType ?? 'no type') : 'Event'}</h2>
          <button className="btn small" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </header>
        {detail.isError && <div className="banner err">Could not load this event.</div>}
        {d === undefined && !detail.isError && <Skeleton rows={4} />}
        {d && (
          <>
            <dl className="meta">
              <dt>Event</dt>
              <dd className="mono">
                {short(d.id)} <Copy text={d.id} label="Copy id" />
              </dd>
              <dt>Received</dt>
              <dd>
                <Rel iso={d.receivedAt} />
              </dd>
              {d.externalEventId !== null && (
                <>
                  <dt>External id</dt>
                  <dd className="mono">{d.externalEventId}</dd>
                </>
              )}
              {d.requestId !== null && (
                <>
                  <dt>Request id</dt>
                  <dd className="mono">{d.requestId}</dd>
                </>
              )}
            </dl>
            <div className="row-flex section-head">
              <h3 className="grow">Payload</h3>
              <Copy text={JSON.stringify(d.payload ?? null, null, 2)} />
            </div>
            <Json value={d.payload ?? '(not JSON, raw body stored)'} />
            <h3 className="section-head">Stored headers</h3>
            <Json value={d.headers ?? {}} />
          </>
        )}
        <h3 className="section-head">Deliveries</h3>
        {deliveries.data?.items.length === 0 && (
          <p className="muted">No deliveries: no subscription matched this event type.</p>
        )}
        {deliveries.data?.items.map((x) => (
          <div key={x.id} className="card item fan">
            <div className="row-flex">
              <strong>{names.get(x.endpointId) ?? short(x.endpointId)}</strong>
              <Badge status={x.status} />
              <span className="muted">
                {x.attemptCount}/{x.attemptLimit} attempts
              </span>
              <span className="grow" />
              {['succeeded', 'failed', 'cancelled'].includes(x.status) && (
                <button
                  className="btn small"
                  onClick={() => {
                    replay.mutate(x.id);
                  }}
                >
                  Replay
                </button>
              )}
            </div>
            <Attempts delivery={x} />
          </div>
        ))}
      </aside>
    </>
  );
}

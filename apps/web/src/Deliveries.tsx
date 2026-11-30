import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { api, delivery, endpoint, page, type Delivery } from './api';
import { Attempts } from './Attempts';
import { useToast } from './toast';
import { Badge, Empty, Rel, short, Skeleton, STATUSES } from './ui';

const deliveryPage = page(delivery);
const endpointPage = page(endpoint);

function useReplay() {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (id: string) => api(delivery, 'POST', `/deliveries/${id}/replay`),
    onSuccess: () => {
      toast('Replay queued');
      return client.invalidateQueries();
    },
    onError: (e) => {
      toast(`Replay failed: ${e.message}`, 'err');
    },
  });
}

export function DeliveryTable({ rows, names }: { rows: Delivery[]; names: Map<string, string> }) {
  const [open, setOpen] = useState<string | undefined>();
  const replay = useReplay();
  return (
    <table className="card">
      <thead>
        <tr>
          <th>Status</th>
          <th>Endpoint</th>
          <th>Event</th>
          <th>Attempts</th>
          <th>Next attempt</th>
          <th>Last error</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {rows.map((d) => (
          <Fragment key={d.id}>
            <tr
              className="row"
              onClick={() => {
                setOpen(open === d.id ? undefined : d.id);
              }}
            >
              <td>
                <Badge status={d.status} />
              </td>
              <td>{names.get(d.endpointId) ?? short(d.endpointId)}</td>
              <td className="mono">{short(d.eventId)}</td>
              <td>
                {d.attemptCount}/{d.attemptLimit}
              </td>
              <td>
                {d.status === 'pending' ? (
                  <Rel iso={d.nextAttemptAt} />
                ) : (
                  <span className="muted">-</span>
                )}
              </td>
              <td className="muted">{d.lastError ?? ''}</td>
              <td>
                {['succeeded', 'failed', 'cancelled'].includes(d.status) && (
                  <button
                    className="btn small"
                    onClick={(e) => {
                      e.stopPropagation();
                      replay.mutate(d.id);
                    }}
                  >
                    Replay
                  </button>
                )}
              </td>
            </tr>
            {open === d.id && (
              <tr>
                <td colSpan={7} className="detail">
                  <div className="muted mono" style={{ marginBottom: 8 }}>
                    delivery {d.id} (also the webhook-id)
                  </div>
                  <Attempts deliveryId={d.id} />
                </td>
              </tr>
            )}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

export function useEndpointNames(): Map<string, string> {
  const q = useQuery({
    queryKey: ['endpoints'],
    queryFn: () => api(endpointPage, 'GET', '/endpoints?limit=200'),
  });
  return new Map((q.data?.items ?? []).map((e) => [e.id, e.name]));
}

export function Deliveries({
  status,
  onStatus,
}: {
  status: string | undefined;
  onStatus: (s: string | undefined) => void;
}) {
  const names = useEndpointNames();
  const q = useInfiniteQuery({
    queryKey: ['deliveries', status],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api(
        deliveryPage,
        'GET',
        `/deliveries?limit=50${status ? `&status=${status}` : ''}${pageParam ? `&cursor=${pageParam}` : ''}`,
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section>
      <div className="toolbar">
        <button
          className={`btn ${status === undefined ? 'primary' : ''}`}
          onClick={() => {
            onStatus(undefined);
          }}
        >
          all
        </button>
        {STATUSES.map((s) => (
          <button
            key={s}
            className={`btn ${status === s ? 'primary' : ''}`}
            onClick={() => {
              onStatus(s);
            }}
          >
            {s}
          </button>
        ))}
      </div>
      {q.isError ? (
        <div className="banner err">Could not load deliveries.</div>
      ) : q.isPending ? (
        <Skeleton />
      ) : rows.length === 0 ? (
        <Empty>No deliveries{status ? ` with status "${status}"` : ''}.</Empty>
      ) : (
        <DeliveryTable rows={rows} names={names} />
      )}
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

import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { api, delivery, page, type Delivery } from './api';
import { Attempts } from './Attempts';
import { useToast } from './toast';
import { useEndpoints, useSources } from './lookups';
import { Badge, Empty, LoadError, Rel, short, Skeleton } from './ui';

const deliveryPage = page(delivery);

export function useReplay() {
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

function DeliveryTable({
  rows,
  names,
  sourceNames,
}: {
  rows: Delivery[];
  names: Map<string, string>;
  sourceNames: Map<string, string>;
}) {
  const [open, setOpen] = useState<string | undefined>();
  const replay = useReplay();
  return (
    <table className="card">
      <thead>
        <tr>
          <th>Status</th>
          <th>Source</th>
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
              <td>{sourceNames.get(d.sourceId) ?? short(d.sourceId)}</td>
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
                <td colSpan={8} className="detail">
                  <div className="muted mono" style={{ marginBottom: 8 }}>
                    delivery {d.id} (also the webhook-id)
                  </div>
                  <Attempts delivery={d} />
                </td>
              </tr>
            )}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

export function Deliveries({
  status,
  onStatus,
}: {
  status: string | undefined;
  onStatus: (s: string | undefined) => void;
}) {
  const [endpointId, setEndpointId] = useState('');
  const endpoints = useEndpoints();
  const names = endpoints.names;
  const sourceNames = useSources().names;
  const q = useInfiniteQuery({
    queryKey: ['deliveries', status, endpointId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api(
        deliveryPage,
        'GET',
        `/deliveries?limit=50${status ? `&status=${status}` : ''}${endpointId ? `&endpointId=${endpointId}` : ''}${pageParam ? `&cursor=${pageParam}` : ''}`,
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section>
      <div className="toolbar">
        <label htmlFor="endpoint-filter" className="muted">
          Endpoint
        </label>
        <select
          id="endpoint-filter"
          value={endpointId}
          onChange={(e) => {
            setEndpointId(e.target.value);
          }}
        >
          <option value="">All endpoints</option>
          {endpoints.items.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
        {status !== undefined && (
          <>
            <span className="muted">Status: {status}</span>
            <button
              className="btn small"
              onClick={() => {
                onStatus(undefined);
              }}
            >
              Show all
            </button>
          </>
        )}
      </div>
      {q.isError ? (
        <LoadError error={q.error} what="deliveries" />
      ) : q.isPending ? (
        <Skeleton />
      ) : rows.length === 0 ? (
        <Empty>No deliveries{status ? ` with status "${status}"` : ''}.</Empty>
      ) : (
        <DeliveryTable rows={rows} names={names} sourceNames={sourceNames} />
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

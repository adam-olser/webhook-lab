import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, eventRow, facets as facetsSchema, histogram, page } from './api';
import { EventPane } from './EventPane';
import { Facets, type FacetKind } from './Facets';
import {
  filterQuery,
  isResult,
  lastRange,
  RESULT_LABEL,
  resultText,
  toggle,
  WINDOW_KEYS,
  type Range,
  type Selection,
  type WindowKey,
} from './explorer-model';
import { Histogram } from './Histogram';
import { useSources } from './lookups';
import { Empty, GettingStarted, LoadError, Rel, ResultBadge, short, Skeleton } from './ui';

const eventPage = page(eventRow);
const NO_FILTER: Selection = { types: [], sourceIds: [], results: [] };
type Closed = Required<Range>;
/** The chart's own range: the last so long, or a stretch zoomed into. */
type View = { window: WindowKey } | { range: Closed };

const clock = (iso: string) =>
  new Date(iso).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

export function Events() {
  const [open, setOpen] = useState<string | undefined>();
  const [view, setView] = useState<View>({ window: '24h' });
  const [brush, setBrush] = useState<Closed | undefined>();
  const [sel, setSel] = useState<Selection>(NO_FILTER);
  const sources = useSources();

  // Relative ranges are worked out when a request is made, so polling slides the window along
  // without changing what the query is called (and so without a flash of loading).
  const chartRange = (): Range =>
    'range' in view ? view.range : lastRange(view.window, Date.now());
  const listRange = (): Range => brush ?? chartRange();
  const viewKey = 'range' in view ? `${view.range.from}/${view.range.to}` : view.window;
  const brushKey = brush === undefined ? '' : `${brush.from}/${brush.to}`;

  const chart = useQuery({
    queryKey: ['events-histogram', viewKey, sel],
    queryFn: () => api(histogram, 'GET', `/events/histogram?${filterQuery(sel, chartRange())}`),
  });
  const counts = useQuery({
    queryKey: ['events-facets', viewKey, brushKey, sel],
    queryFn: () => api(facetsSchema, 'GET', `/events/facets?${filterQuery(sel, listRange())}`),
  });
  const q = useInfiniteQuery({
    queryKey: ['events', viewKey, brushKey, sel],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api(
        eventPage,
        'GET',
        `/events?limit=30&${filterQuery(sel, listRange())}${pageParam ? `&cursor=${pageParam}` : ''}`,
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const events = q.data?.pages.flatMap((p) => p.items) ?? [];
  const filtered = sel.types.length + sel.sourceIds.length + sel.results.length > 0;

  if (q.isError) return <LoadError error={q.error} what="events" />;

  const reset = () => {
    setOpen(undefined);
    setBrush(undefined);
  };
  const onToggle = (kind: FacetKind, value: string) => {
    setSel((prev) => {
      if (kind !== 'results') return { ...prev, [kind]: toggle(prev[kind], value) };
      return isResult(value) ? { ...prev, results: toggle(prev.results, value) } : prev;
    });
    setOpen(undefined);
  };
  const chips = [
    ...sel.types.map((v) => ({ kind: 'types' as const, label: `type: ${v}`, value: v })),
    ...sel.sourceIds.map((v) => ({
      kind: 'sourceIds' as const,
      label: `source: ${sources.names.get(v) ?? short(v)}`,
      value: v,
    })),
    ...sel.results.map((v) => ({
      kind: 'results' as const,
      label: `result: ${RESULT_LABEL[v]}`,
      value: v,
    })),
  ];

  return (
    <div className="split">
      <section className="split-main explorer">
        <div className="toolbar">
          <div className="chips" aria-label="Active filters">
            {chips.map((c) => (
              <button
                key={`${c.kind}:${c.value}`}
                className="chip mono"
                aria-label={`Remove ${c.label}`}
                onClick={() => {
                  onToggle(c.kind, c.value);
                }}
              >
                {c.label} <span aria-hidden="true">×</span>
              </button>
            ))}
            {'range' in view && (
              <button
                className="chip"
                aria-label="Back to the last 24 hours"
                onClick={() => {
                  setView({ window: '24h' });
                  reset();
                }}
              >
                {clock(view.range.from)} to {clock(view.range.to)} <span aria-hidden="true">×</span>
              </button>
            )}
          </div>
          <div className="seg-control" role="group" aria-label="Time range">
            {WINDOW_KEYS.map((w) => (
              <button
                key={w}
                aria-pressed={'window' in view && view.window === w}
                onClick={() => {
                  setView({ window: w });
                  reset();
                }}
              >
                {w}
              </button>
            ))}
          </div>
        </div>

        <div className="card chart-card">
          {chart.isError ? (
            <LoadError error={chart.error} what="the chart" />
          ) : chart.data === undefined ? (
            <Skeleton rows={3} />
          ) : (
            <Histogram
              buckets={chart.data.buckets}
              bucketSeconds={chart.data.bucketSeconds}
              brush={brush}
              onBrush={(r) => {
                setBrush(r);
                setOpen(undefined);
              }}
              onZoom={(r) => {
                setView({ range: r });
                reset();
              }}
            />
          )}
        </div>

        <div className="explorer-body">
          <Facets
            facets={counts.data}
            selection={sel}
            sourceNames={sources.names}
            onToggle={onToggle}
            onClear={() => {
              setSel(NO_FILTER);
              setOpen(undefined);
            }}
          />
          <div className="explorer-list">
            {q.isPending ? (
              <Skeleton />
            ) : events.length === 0 ? (
              !filtered && brush === undefined && sources.loaded && sources.items.length === 0 ? (
                <GettingStarted />
              ) : (
                <Empty>No events match. Try a longer time range, or clear a filter.</Empty>
              )
            ) : (
              <table className="card">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Source</th>
                    <th>Delivery</th>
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
                      <td className="mono">
                        {e.eventType ?? <span className="muted">no type</span>}
                      </td>
                      <td className="muted">
                        {sources.names.get(e.sourceId) ?? short(e.sourceId)}
                      </td>
                      <td>
                        <ResultBadge result={e.result}>
                          {resultText(e)}
                          {e.result === 'pending' && e.nextAttemptAt !== null && (
                            <>
                              , next <Rel iso={e.nextAttemptAt} />
                            </>
                          )}
                        </ResultBadge>
                      </td>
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
          </div>
        </div>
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

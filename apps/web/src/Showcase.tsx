import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, publicApi, publicEvents, publicOverview, publicSeries } from './api';
import { TrafficChart } from './Chart';
import { Badge, Logo, Rel, Skeleton, successRate } from './ui';

const WINDOWS = ['1h', '6h', '24h', '7d'] as const;
type Window = (typeof WINDOWS)[number];

const nf = new Intl.NumberFormat('en-US');

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string | undefined }) {
  return (
    <div className="card kpi">
      <div className="l">{label}</div>
      <div className="big">{value}</div>
      {hint !== undefined && <div className="muted hint">{hint}</div>}
    </div>
  );
}

/** What a visitor sees without a key: aggregate numbers only, read from the public routes. */
export function Showcase() {
  const [win, setWin] = useState<Window>('24h');
  const overview = useQuery({
    queryKey: ['public-overview'],
    queryFn: () => publicApi(publicOverview, '/overview'),
  });
  const series = useQuery({
    queryKey: ['public-series', win],
    queryFn: () => publicApi(publicSeries, `/timeseries?window=${win}`),
  });
  const recent = useQuery({
    queryKey: ['public-events'],
    queryFn: () => publicApi(publicEvents, '/events?limit=15'),
  });

  const disabled = overview.error instanceof ApiError && overview.error.status === 404;
  const o = overview.data;
  const rate = o ? successRate(o.deliveries) : null;
  const inFlight = o ? (o.deliveries.pending ?? 0) + (o.deliveries.processing ?? 0) : 0;

  return (
    <div className="wrap showcase">
      <header className="top">
        <div className="brand">
          <Logo />
          <h1>Webhook Lab</h1>
        </div>
        <div className="row-flex">
          <span className="live">
            <span className="dot" /> live
          </span>
          <a className="btn small" href="#/admin">
            Admin
          </a>
        </div>
      </header>

      <section className="hero">
        <h2>Live webhook traffic</h2>
        <p className="muted">
          Events are received, fanned out to subscribed endpoints, signed, retried with backoff and
          tracked. This page shows aggregate activity only
          {o && o.sources.length > 0 && (
            <>
              {' '}
              from <strong>{o.sources.map((s) => s.name).join(', ')}</strong>
            </>
          )}
          : no payloads, URLs or credentials.
        </p>
      </section>

      {disabled ? (
        <div className="card onboarding">
          <h2>Public view is not enabled</h2>
          <p className="muted">
            The operator has not chosen a source to show. Sign in as admin to use the dashboard.
          </p>
        </div>
      ) : (
        <>
          <div className="kpis">
            <Kpi label="Events received" value={o ? nf.format(o.events.total) : '-'} />
            <Kpi label="Last 24 hours" value={o ? nf.format(o.events.last24h) : '-'} />
            <Kpi
              label="Delivery success"
              value={rate === null ? '-' : `${String(rate)}%`}
              hint={o ? `${nf.format(inFlight)} in flight` : undefined}
            />
            <Kpi
              label="Latency p95"
              value={o?.latencyMs ? `${String(o.latencyMs.p95)} ms` : '-'}
              hint={o?.latencyMs ? `median ${String(o.latencyMs.p50)} ms` : undefined}
            />
          </div>

          <div className="card chart-card">
            <div className="row-flex">
              <h3 className="grow">Traffic</h3>
              {WINDOWS.map((w) => (
                <button
                  key={w}
                  className={`btn small ${w === win ? 'primary' : ''}`}
                  onClick={() => {
                    setWin(w);
                  }}
                >
                  {w}
                </button>
              ))}
            </div>
            {series.data ? (
              <TrafficChart points={series.data.points} window={win} />
            ) : series.isError ? (
              <div className="banner err">Could not load the chart.</div>
            ) : (
              <Skeleton rows={4} />
            )}
          </div>

          <h3 className="section-title">Recent events</h3>
          {recent.data ? (
            recent.data.items.length === 0 ? (
              <div className="card empty">No events yet.</div>
            ) : (
              <ul className="card feed">
                {recent.data.items.map((e) => (
                  <li key={e.id}>
                    <div className="row-flex">
                      <strong>{e.eventType ?? 'no type'}</strong>
                      <span className="grow" />
                      <span className="muted">
                        <Rel iso={e.receivedAt} />
                      </span>
                    </div>
                    <div className="chips">
                      {e.deliveries.length === 0 && (
                        <span className="muted">no subscriber matched</span>
                      )}
                      {e.deliveries.map((d) => (
                        <span key={d.endpoint} className="chip">
                          {d.endpoint} <Badge status={d.status} />
                          {d.attemptCount > 1 && (
                            <span className="muted">
                              {d.attemptCount}/{d.attemptLimit}
                            </span>
                          )}
                        </span>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <Skeleton />
          )}
        </>
      )}
    </div>
  );
}

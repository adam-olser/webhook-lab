import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, getKey, publicApi, publicEvents, publicOverview, publicSeries } from './api';
import { hasSignedInBefore } from './auth';
import { Link } from './navigation';
import { TrafficChart } from './Chart';
import { Badge, Logo, Rel, Skeleton, STATUSES, StatusGlyph, successRate } from './ui';

const WINDOWS = ['1h', '6h', '24h', '7d'] as const;
type Window = (typeof WINDOWS)[number];

const nf = new Intl.NumberFormat('en-US');

const STEPS = [
  [
    '01',
    'RECEIVE',
    'A source gets an event',
    'Each source has its own ingest URL. Signed sources are verified before anything is stored.',
  ],
  [
    '02',
    'STORE',
    'Saved before it is sent',
    'The event and one delivery per subscribed endpoint commit in a single transaction.',
  ],
  [
    '03',
    'DELIVER',
    'Signed, retried, never lost',
    'Every request is signed with Standard Webhooks and retried with backoff on failure.',
  ],
  [
    '04',
    'RECORD',
    'Every attempt on record',
    'Status, latency and response are kept per attempt, and any delivery can be replayed.',
  ],
] as const;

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
  const total = o ? STATUSES.reduce((n, s) => n + (o.deliveries[s] ?? 0), 0) : 0;

  return (
    <div className="site showcase">
      <header className="site-head">
        <div className="brand">
          <Logo size={34} />
          <span className="brand-name">Webhook Lab</span>
        </div>
        <div className="row-flex">
          <span className="live">
            <span className="dot" /> Live, every 3 s
          </span>
          <a href="/docs">Docs</a>
          <a href="https://github.com/adam-olser/webhook-lab" rel="noopener noreferrer">
            Source
          </a>
          <Link className="btn" href="/events">
            {getKey() !== '' || hasSignedInBefore() ? 'Dashboard' : 'Sign in'}
          </Link>
        </div>
      </header>

      <section className="band">
        <div className="inner">
          <p className="eyebrow">Live webhook traffic</p>
          <h1>Every event in. Every delivery out. Every attempt on record.</h1>
          <p className="lede">
            Events are received, fanned out to subscribed endpoints, signed, retried with backoff
            and tracked. This page shows aggregate activity only
            {o && o.sources.length > 0 && (
              <>
                {' '}
                from <strong>{o.sources.map((s) => s.name).join(', ')}</strong>
              </>
            )}
            : no payloads, URLs or credentials.
          </p>
          <div className="steps">
            {STEPS.map(([n, label, title, text]) => (
              <div key={n} className="card step">
                <span className="mono accent">
                  {n} · {label}
                </span>
                <strong>{title}</strong>
                <span className="muted">{text}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <main className="inner">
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

            <div className="split">
              <div className="card chart-card split-main">
                <div className="row-flex">
                  <h2 className="grow">Traffic</h2>
                  <div className="seg-control" role="group" aria-label="Time window">
                    {WINDOWS.map((w) => (
                      <button
                        key={w}
                        aria-pressed={w === win}
                        onClick={() => {
                          setWin(w);
                        }}
                      >
                        {w}
                      </button>
                    ))}
                  </div>
                </div>
                {series.data ? (
                  <TrafficChart points={series.data.points} window={win} />
                ) : series.isError ? (
                  <div className="banner err">Could not load the chart.</div>
                ) : (
                  <Skeleton rows={4} />
                )}
                <p className="muted hint">
                  About one delivery in five to the demo receiver fails its first two attempts on
                  purpose (a 503, then a retry after a backoff) so retries are visible. The failed
                  attempts above are those, not an outage.
                </p>
              </div>

              <section className="card status-card" aria-labelledby="by-status">
                <h2 id="by-status">Deliveries by status</h2>
                <div className="dist" role="img" aria-label="Delivery status distribution">
                  {STATUSES.map((s) => (
                    <span
                      key={s}
                      className={`seg ${s}`}
                      style={{ flexGrow: o?.deliveries[s] ?? 0 }}
                    />
                  ))}
                </div>
                <ul className="status-list">
                  {STATUSES.map((s) => (
                    <li key={s} className={s}>
                      <StatusGlyph status={s} />
                      <span>{s}</span>
                      <span className="mono">{nf.format(o?.deliveries[s] ?? 0)}</span>
                    </li>
                  ))}
                </ul>
                <p className="muted hint">{nf.format(total)} deliveries in total.</p>
              </section>
            </div>

            <h2 className="section-title">Recent events</h2>
            {recent.data ? (
              recent.data.items.length === 0 ? (
                <div className="card empty">No events yet.</div>
              ) : (
                <ul className="card feed" aria-label="Recent events">
                  {recent.data.items.map((e) => (
                    <li key={e.id}>
                      <strong className="mono">{e.eventType ?? 'no type'}</strong>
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
                      <span className="muted">
                        <Rel iso={e.receivedAt} />
                      </span>
                    </li>
                  ))}
                </ul>
              )
            ) : (
              <Skeleton />
            )}
          </>
        )}
        <footer className="site-foot muted">
          <span>Self-hosted on a single free VM: Fastify, BullMQ, PostgreSQL, Redis, Caddy.</span>
          <span>Endpoint, source and event-type names on this page are public.</span>
        </footer>
      </main>
    </div>
  );
}

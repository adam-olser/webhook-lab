export interface SeriesPoint {
  t: string;
  events: number;
  ok: number;
  failed: number;
}

/** Pure geometry for the traffic chart: bars are attempts (ok, failed stacked), the line is events. */
export function chartModel(points: readonly SeriesPoint[], width: number, height: number) {
  const max = Math.max(1, ...points.flatMap((p) => [p.ok + p.failed, p.events]));
  const slot = points.length === 0 ? 0 : width / points.length;
  const barW = Math.max(1, slot * 0.7);
  const bars = points.map((p, i) => ({
    x: i * slot + (slot - barW) / 2,
    w: barW,
    okH: (p.ok / max) * height,
    failH: (p.failed / max) * height,
    point: p,
  }));
  const line = points
    .map(
      (p, i) =>
        `${i === 0 ? 'M' : 'L'}${(i * slot + slot / 2).toFixed(1)} ${(height - (p.events / max) * height).toFixed(1)}`,
    )
    .join(' ');
  return { max, bars, line };
}

const W = 720;
const H = 180;

const LABELS = {
  '1h': { hour: '2-digit', minute: '2-digit' },
  '6h': { hour: '2-digit', minute: '2-digit' },
  '24h': { weekday: 'short', hour: '2-digit', minute: '2-digit' },
  '7d': { month: 'short', day: 'numeric' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

export function TrafficChart({
  points,
  window,
}: {
  points: readonly SeriesPoint[];
  window: keyof typeof LABELS;
}) {
  const m = chartModel(points, W, H);
  const label = (iso: string) => new Date(iso).toLocaleString([], LABELS[window]);
  const first = points[0];
  const last = points.at(-1);
  return (
    <figure className="chart">
      <svg
        viewBox={`0 0 ${String(W)} ${String(H + 22)}`}
        role="img"
        aria-label="Events received and delivery attempts over time"
      >
        {[0, 0.5, 1].map((f) => (
          <line key={f} x1="0" x2={W} y1={H - f * H} y2={H - f * H} className="grid" />
        ))}
        {m.bars.map((b) => (
          <g key={b.point.t}>
            <title>
              {`${label(b.point.t)}: ${String(b.point.events)} events, ${String(b.point.ok)} ok, ${String(b.point.failed)} failed attempts`}
            </title>
            <rect x={b.x} y={H - b.okH} width={b.w} height={b.okH} className="bar-ok" />
            <rect
              x={b.x}
              y={H - b.okH - b.failH}
              width={b.w}
              height={b.failH}
              className="bar-fail"
            />
          </g>
        ))}
        <path d={m.line} className="line" />
        <text x="0" y={H + 16} className="axis">
          {first ? label(first.t) : ''}
        </text>
        <text x={W} y={H + 16} textAnchor="end" className="axis">
          {last ? label(last.t) : ''}
        </text>
        <text x="4" y="12" className="axis">
          {m.max}
        </text>
      </svg>
      <figcaption className="legend">
        <span>
          <i className="sw ok" /> attempts ok
        </span>
        <span>
          <i className="sw fail" /> attempts failed
        </span>
        <span>
          <i className="sw ev" /> events received
        </span>
      </figcaption>
    </figure>
  );
}

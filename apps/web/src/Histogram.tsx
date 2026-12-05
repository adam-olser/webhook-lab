import { useEffect, useRef, useState } from 'react';
import { barModel, brushRange, type Bucket, type Range } from './explorer-model';

const HEIGHT = 170;
const nf = new Intl.NumberFormat('en-US');
type Brush = Required<Range>;

const OUTCOMES = ['delivered', 'recovered', 'pending', 'failed', 'cancelled', 'none'] as const;
const plural = (n: number, word: string) => `${nf.format(n)} ${word}${n === 1 ? '' : 's'}`;

/** A time that is enough to place a bar: the clock within a day, the day too beyond it. */
function timeLabel(iso: string, spanSeconds: number): string {
  const day = spanSeconds > 86_400;
  return new Date(iso).toLocaleString([], {
    ...(day ? { weekday: 'short' as const } : {}),
    hour: '2-digit',
    minute: '2-digit',
  });
}

function barTitle(b: Bucket, spanSeconds: number): string {
  const parts = OUTCOMES.filter((k) => b[k] > 0).map((k) => `${nf.format(b[k])} ${k}`);
  return `${timeLabel(b.t, spanSeconds)}: ${plural(b.total, 'event')}${parts.length > 0 ? `, ${parts.join(', ')}` : ''}`;
}

/**
 * Events over time as stacked bars. Drag across it (or click one bar) to pick a range: the list
 * and the filters follow the pick, and "Zoom in" makes it the chart's own range. Pointer only; the
 * range buttons above are the keyboard route to the same places.
 */
export function Histogram({
  buckets,
  bucketSeconds,
  brush,
  onBrush,
  onZoom,
}: {
  buckets: readonly Bucket[];
  bucketSeconds: number;
  brush: Brush | undefined;
  onBrush: (range: Brush | undefined) => void;
  onZoom: (range: Brush) => void;
}) {
  const bars = barModel(buckets, HEIGHT);
  const max = Math.max(0, ...buckets.map((b) => b.total));
  const span = buckets.length * bucketSeconds;
  const drag = useRef<{ a: number; b: number } | undefined>(undefined);
  const [live, setLive] = useState<{ a: number; b: number } | undefined>();

  const commit = () => {
    const d = drag.current;
    drag.current = undefined;
    setLive(undefined);
    if (d !== undefined) onBrush(brushRange(buckets, bucketSeconds, d.a, d.b));
  };
  // A drag that ends outside the chart still counts as ending where it last was.
  useEffect(() => {
    const up = () => {
      if (drag.current !== undefined) commit();
    };
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointerup', up);
    };
  });

  const inBrush = (t: string) =>
    brush !== undefined &&
    Date.parse(t) >= Date.parse(brush.from) &&
    Date.parse(t) < Date.parse(brush.to);
  const selected = (i: number, t: string): boolean => {
    if (live !== undefined) return i >= Math.min(live.a, live.b) && i <= Math.max(live.a, live.b);
    return brush === undefined || inBrush(t);
  };
  const picked = buckets.filter((b) => inBrush(b.t)).reduce((n, b) => n + b.total, 0);
  const total = buckets.reduce((n, b) => n + b.total, 0);
  const first = buckets[0];
  const last = buckets.at(-1);

  return (
    <figure className="hist">
      {brush !== undefined && (
        <div className="brush-bar">
          <span>
            {timeLabel(brush.from, span)} to {timeLabel(brush.to, span)},{' '}
            <strong>{plural(picked, 'event')} selected</strong>
          </span>
          <button
            className="btn small primary"
            onClick={() => {
              onZoom(brush);
            }}
          >
            Zoom in
          </button>
          <button
            className="btn small"
            onClick={() => {
              onBrush(undefined);
            }}
          >
            Clear selection
          </button>
        </div>
      )}
      <div className="hist-body">
        <div className="hist-y" aria-hidden="true">
          <span>{nf.format(max)}</span>
          <span>0</span>
        </div>
        <div
          className="hist-bars"
          role="img"
          aria-label={`${plural(total, 'event')} over ${String(buckets.length)} intervals, by delivery result`}
          style={{ height: HEIGHT }}
        >
          {bars.map((bar, i) => (
            <div
              key={bar.bucket.t}
              className={`hcol ${selected(i, bar.bucket.t) ? '' : 'dim'}`}
              title={barTitle(bar.bucket, span)}
              onPointerDown={() => {
                drag.current = { a: i, b: i };
                setLive(drag.current);
              }}
              onPointerEnter={() => {
                if (drag.current === undefined) return;
                drag.current = { a: drag.current.a, b: i };
                setLive(drag.current);
              }}
              onPointerUp={() => {
                if (drag.current === undefined) return;
                drag.current = { a: drag.current.a, b: i };
                commit();
              }}
            >
              {[...bar.segments].reverse().map((s) => (
                <div key={s.kind} className={`hseg ${s.kind}`} style={{ height: s.height }} />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="hist-x" aria-hidden="true">
        <span>{first ? timeLabel(first.t, span) : ''}</span>
        <span>{last ? timeLabel(last.t, span) : ''}</span>
      </div>
      <figcaption className="legend">
        <span>
          <i className="sw ok" /> delivered
        </span>
        <span>
          <i className="sw warn" /> recovered after a retry
        </span>
        <span>
          <i className="sw info" /> retrying
        </span>
        <span>
          <i className="sw fail" /> failed
        </span>
        <span>
          <i className="sw idle" /> cancelled or no delivery
        </span>
      </figcaption>
    </figure>
  );
}

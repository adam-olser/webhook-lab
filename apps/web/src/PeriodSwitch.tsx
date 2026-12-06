import { useState } from 'react';
import { WINDOW_KEYS, type Range, type WindowKey } from './explorer-model';
import type { View } from './url-state';

/** A time from a `datetime-local` input, in the browser's zone, as an ISO instant. */
const instant = (local: string): number => new Date(local).getTime();

/**
 * The time range: 1h, 6h, 24h and 7d with one click, or **Custom** for an exact start and end.
 * None of the buttons is pressed while an exact range is shown.
 */
export function PeriodSwitch({
  view,
  onPick,
  onRange,
}: {
  view: View;
  onPick: (window: WindowKey) => void;
  onRange: (range: Required<Range>) => void;
}) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const valid = from !== '' && to !== '' && instant(from) < instant(to);
  return (
    <div className="range-picker">
      <div className="seg-control" role="group" aria-label="Time range">
        {WINDOW_KEYS.map((w) => (
          <button
            key={w}
            aria-pressed={'window' in view && view.window === w}
            onClick={() => {
              onPick(w);
            }}
          >
            {w}
          </button>
        ))}
      </div>
      <details className="range-custom">
        <summary className="btn small">Custom</summary>
        <form
          className="range-form card"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid)
              onRange({
                from: new Date(instant(from)).toISOString(),
                to: new Date(instant(to)).toISOString(),
              });
          }}
        >
          <label>
            <span className="label">From</span>
            <input
              type="datetime-local"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
              }}
            />
          </label>
          <label>
            <span className="label">To</span>
            <input
              type="datetime-local"
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
              }}
            />
          </label>
          <button className="btn primary small" disabled={!valid}>
            Apply
          </button>
        </form>
      </details>
    </div>
  );
}

const time = (iso: string) =>
  new Date(iso).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/** What an exact range is called, and the way back to the last 24 hours. Nothing for a period. */
export function RangeChip({ view, onReset }: { view: View; onReset: () => void }) {
  if (!('range' in view)) return null;
  return (
    <button className="chip" aria-label="Back to the last 24 hours" onClick={onReset}>
      {time(view.range.from)} to {time(view.range.to)} <span aria-hidden="true">×</span>
    </button>
  );
}

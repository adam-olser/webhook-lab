import { WINDOW_KEYS, type WindowKey } from './explorer-model';
import type { View } from './url-state';

/** The 1h, 6h, 24h, 7d buttons. None is pressed while an exact range is shown. */
export function PeriodSwitch({
  view,
  onPick,
}: {
  view: View;
  onPick: (window: WindowKey) => void;
}) {
  return (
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

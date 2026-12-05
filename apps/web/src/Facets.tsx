import { useId } from 'react';
import { isResult, RESULT_LABEL, type Result, type Selection } from './explorer-model';

const nf = new Intl.NumberFormat('en-US');

export interface FacetCounts {
  readonly types: readonly { value: string; count: number }[];
  readonly sources: readonly { value: string; count: number }[];
  readonly results: readonly { value: Result; count: number }[];
}
export type FacetKind = keyof Selection;

interface Item {
  readonly value: string;
  readonly count: number;
}

/** What the server counted, plus any chosen value that now counts nothing (it must stay untickable). */
function withChosen(items: readonly Item[], chosen: readonly string[]): Item[] {
  const missing = chosen.filter((v) => !items.some((i) => i.value === v));
  return [...items, ...missing.map((value) => ({ value, count: 0 }))];
}

function Group({
  title,
  kind,
  items,
  chosen,
  label,
  mono,
  onToggle,
}: {
  title: string;
  kind: FacetKind;
  items: readonly Item[];
  chosen: readonly string[];
  label: (value: string) => string;
  mono?: boolean;
  onToggle: (kind: FacetKind, value: string) => void;
}) {
  const heading = useId();
  const rows = withChosen(items, chosen);
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className="facet" role="group" aria-labelledby={heading}>
      <h3 id={heading}>{title}</h3>
      {rows.length === 0 && <p className="muted">Nothing in this range.</p>}
      {rows.map((r) => (
        <label key={r.value} className="facet-row">
          <input
            type="checkbox"
            checked={chosen.includes(r.value)}
            onChange={() => {
              onToggle(kind, r.value);
            }}
          />
          <span className={`facet-name ${mono ? 'mono' : ''}`}>{label(r.value)}</span>
          <span className="mono muted">{nf.format(r.count)}</span>
          <span className="fbar" aria-hidden="true">
            <i style={{ width: `${String((r.count / max) * 100)}%` }} />
          </span>
        </label>
      ))}
    </div>
  );
}

/** Counts per type, source and delivery result for the filtered events; tick values to narrow. */
export function Facets({
  facets,
  selection,
  sourceNames,
  onToggle,
  onClear,
}: {
  facets: FacetCounts | undefined;
  selection: Selection;
  sourceNames: ReadonlyMap<string, string>;
  onToggle: (kind: FacetKind, value: string) => void;
  onClear: () => void;
}) {
  const any = selection.types.length + selection.sourceIds.length + selection.results.length > 0;
  return (
    <aside className="card facets" aria-label="Filters">
      {facets === undefined ? (
        <p className="muted">Loading filters…</p>
      ) : (
        <>
          <Group
            title="Type"
            kind="types"
            items={facets.types}
            chosen={selection.types}
            label={(v) => v}
            mono
            onToggle={onToggle}
          />
          <Group
            title="Source"
            kind="sourceIds"
            items={facets.sources}
            chosen={selection.sourceIds}
            label={(v) => sourceNames.get(v) ?? v.slice(0, 8)}
            onToggle={onToggle}
          />
          <Group
            title="Delivery result"
            kind="results"
            items={facets.results}
            chosen={selection.results}
            label={(v) => (isResult(v) ? RESULT_LABEL[v] : v)}
            onToggle={onToggle}
          />
        </>
      )}
      {any && (
        <button className="btn" onClick={onClear}>
          Clear all filters
        </button>
      )}
    </aside>
  );
}

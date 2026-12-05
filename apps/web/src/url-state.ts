import { z } from 'zod';
import {
  DELIVERY_STATUSES,
  type DeliveryStatus,
  RESULTS,
  WINDOW_KEYS,
  type Selection,
  type WindowKey,
} from './explorer-model';

/**
 * What the address says about what is on screen: the time range and the filters. The address is
 * the state, so a view can be shared and survives a refresh. Anything in it that is not valid is
 * dropped, never an error: a stale or hand-edited link still opens, just wider.
 */

/** The chart's range: the last so long, or an exact stretch (set by zooming in). */
export type View =
  | { readonly window: WindowKey }
  | { readonly range: { readonly from: string; readonly to: string } };

export interface ExplorerState {
  readonly view: View;
  readonly selection: Selection;
}

const DEFAULT_WINDOW: WindowKey = '24h';
/** The most values of one filter the API takes. */
const MOST = 20;

const period = z.enum(WINDOW_KEYS);
const instant = z.iso.datetime();
const type = z.string().min(1).max(100);
const source = z.uuid();
const result = z.enum(RESULTS);
const status = z.enum(DELIVERY_STATUSES);

function every<T>(params: URLSearchParams, key: string, item: z.ZodType<T>): T[] {
  const out: T[] = [];
  for (const raw of params.getAll(key)) {
    const parsed = item.safeParse(raw);
    if (parsed.success && !out.includes(parsed.data)) out.push(parsed.data);
    if (out.length === MOST) break;
  }
  return out;
}

function parseView(q: URLSearchParams): View {
  const start = instant.safeParse(q.get('start'));
  const end = instant.safeParse(q.get('end'));
  const named = period.safeParse(q.get('period'));
  return start.success && end.success && Date.parse(start.data) < Date.parse(end.data)
    ? { range: { from: start.data, to: end.data } }
    : { window: named.success ? named.data : DEFAULT_WINDOW };
}

function writeView(q: URLSearchParams, view: View): void {
  if ('range' in view) {
    q.set('start', view.range.from);
    q.set('end', view.range.to);
  } else if (view.window !== DEFAULT_WINDOW) {
    q.set('period', view.window);
  }
}

export function parseExplorer(search: string): ExplorerState {
  const q = new URLSearchParams(search);
  return {
    view: parseView(q),
    selection: {
      types: every(q, 'type', type),
      sourceIds: every(q, 'source', source),
      results: every(q, 'result', result),
    },
  };
}

/** The query string for a state, `''` when it is the default, so a plain page has a plain address. */
export function writeExplorer({ view, selection }: ExplorerState): string {
  const q = new URLSearchParams();
  writeView(q, view);
  for (const t of selection.types) q.append('type', t);
  for (const s of selection.sourceIds) q.append('source', s);
  for (const r of selection.results) q.append('result', r);
  return withQuestionMark(q);
}

export interface DeliveriesState {
  readonly view: View;
  readonly status: DeliveryStatus | undefined;
}

export function parseDeliveries(search: string): DeliveriesState {
  const q = new URLSearchParams(search);
  const parsed = status.safeParse(q.get('status'));
  return { view: parseView(q), status: parsed.success ? parsed.data : undefined };
}

export function writeDeliveries({ view, status: picked }: DeliveriesState): string {
  const q = new URLSearchParams();
  writeView(q, view);
  if (picked !== undefined) q.set('status', picked);
  return withQuestionMark(q);
}

/** Just the range, so it can follow you from one page to another. */
export function writeRange(view: View): string {
  const q = new URLSearchParams();
  writeView(q, view);
  return withQuestionMark(q);
}

// A colon is fine in a query, and a time reads better with them.
const withQuestionMark = (q: URLSearchParams): string => {
  const text = q.toString().replaceAll('%3A', ':');
  return text === '' ? '' : `?${text}`;
};

/** The pure half of the events explorer: what to ask for, and how to draw and word the answer. */

export const RESULTS = [
  'delivered',
  'recovered',
  'pending',
  'failed',
  'cancelled',
  'none',
] as const;
export type Result = (typeof RESULTS)[number];

export const isResult = (v: string): v is Result => RESULTS.some((r) => r === v);

export const RESULT_LABEL: Record<Result, string> = {
  delivered: 'Delivered',
  recovered: 'Recovered after a retry',
  pending: 'Retrying',
  failed: 'Failed',
  cancelled: 'Cancelled',
  none: 'No delivery',
};

export const WINDOW_KEYS = ['1h', '6h', '24h', '7d'] as const;
export type WindowKey = (typeof WINDOW_KEYS)[number];
const WINDOWS: Record<WindowKey, number> = {
  '1h': 3_600_000,
  '6h': 21_600_000,
  '24h': 86_400_000,
  '7d': 604_800_000,
};

/** The states a delivery can be in; shared by the filter buttons and the address. */
export const DELIVERY_STATUSES = [
  'pending',
  'processing',
  'succeeded',
  'failed',
  'cancelled',
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export interface Selection {
  readonly types: readonly string[];
  readonly sourceIds: readonly string[];
  readonly results: readonly Result[];
}
/** `to` is left open for "until now", so the server can end the chart on a round bucket edge. */
export interface Range {
  readonly from: string;
  readonly to?: string;
}

export interface Bucket {
  readonly t: string;
  readonly total: number;
  readonly delivered: number;
  readonly recovered: number;
  readonly pending: number;
  readonly failed: number;
  readonly cancelled: number;
  readonly none: number;
}

export function filterQuery(sel: Selection, range: Range): string {
  const q = new URLSearchParams();
  for (const t of sel.types) q.append('types', t);
  for (const s of sel.sourceIds) q.append('sourceIds', s);
  for (const r of sel.results) q.append('results', r);
  q.set('from', range.from);
  if (range.to !== undefined) q.set('to', range.to);
  return q.toString();
}

export function lastRange(window: WindowKey, nowMs: number): Range {
  return { from: new Date(nowMs - WINDOWS[window]).toISOString() };
}

export function toggle<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

type SegmentKind = 'delivered' | 'recovered' | 'pending' | 'failed' | 'other';
interface Segment {
  readonly kind: SegmentKind;
  readonly count: number;
  readonly height: number;
}

/** Below this a segment would vanish, and a lone failure next to thousands of successes must not. */
const MIN_SEGMENT_PX = 2;

/**
 * Bars for the histogram, scaled to the busiest bucket. Bottom to top: delivered, recovered,
 * pending, failed, and one muted segment for cancelled and unmatched events.
 */
export function barModel(buckets: readonly Bucket[], heightPx: number) {
  const max = Math.max(1, ...buckets.map((b) => b.total));
  return buckets.map((b) => {
    const counts: [SegmentKind, number][] = [
      ['delivered', b.delivered],
      ['recovered', b.recovered],
      ['pending', b.pending],
      ['failed', b.failed],
      ['other', b.cancelled + b.none],
    ];
    const segments: Segment[] = counts
      .filter(([, count]) => count > 0)
      .map(([kind, count]) => ({
        kind,
        count,
        height: Math.max(MIN_SEGMENT_PX, (count / max) * heightPx),
      }));
    return { bucket: b, segments };
  });
}

/** The time range covered by dragging from one bar to another (either way round). */
export function brushRange(
  buckets: readonly Bucket[],
  bucketSeconds: number,
  a: number,
  b: number,
): Required<Range> | undefined {
  const first = buckets[Math.min(a, b)];
  const last = buckets[Math.max(a, b)];
  if (first === undefined || last === undefined) return undefined;
  return {
    from: first.t,
    to: new Date(Date.parse(last.t) + bucketSeconds * 1000).toISOString(),
  };
}

const plural = (n: number, word: string) => `${String(n)} ${word}${n === 1 ? '' : 's'}`;

export function resultText(row: { readonly result: Result; readonly attempts: number }): string {
  switch (row.result) {
    case 'delivered':
      return `Delivered, ${plural(row.attempts, 'attempt')}`;
    case 'recovered':
      return `Recovered, ${plural(row.attempts, 'attempt')}`;
    case 'failed':
      return `Failed, ${plural(row.attempts, 'attempt')}`;
    case 'pending':
      return row.attempts === 0 ? 'Waiting to send' : 'Retrying';
    case 'cancelled':
      return 'Cancelled';
    case 'none':
      return 'No delivery';
  }
}

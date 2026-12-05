/** Steps a chart may use, in seconds: round numbers a reader can place on a clock. */
const COARSEST = 86_400;
const STEPS = [60, 300, 900, 1800, 3600, 10_800, 21_600, COARSEST] as const;

/** Enough bars to show a shape, few enough to stay legible on a laptop screen. */
export const MAX_BUCKETS = 60;

/** The finest step that keeps a range within `MAX_BUCKETS` bars (a day is the coarsest). */
export function pickBucketSeconds(rangeSeconds: number): number {
  return STEPS.find((step) => Math.ceil(rangeSeconds / step) <= MAX_BUCKETS) ?? COARSEST;
}

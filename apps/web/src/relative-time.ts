/** "4s ago", "in 2m", "1h 8m ago". Seconds show only in the first minute, so older rows change once a minute. */
export function relativeTime(iso: string, now: number): string {
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000);
  const abs = Math.abs(seconds);
  const text =
    abs < 60
      ? `${String(abs)}s`
      : abs < 3600
        ? `${String(Math.floor(abs / 60))}m`
        : `${String(Math.floor(abs / 3600))}h ${String(Math.floor((abs % 3600) / 60))}m`;
  return seconds > 0 ? `in ${text}` : `${text} ago`;
}

// One timer for every relative time on the page. Each subscriber re-reads its own text and React
// re-renders it only if that text changed, so a table of old rows is not touched every second.
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

export function subscribeToClock(onTick: () => void): () => void {
  listeners.add(onTick);
  timer ??= setInterval(() => {
    for (const listener of listeners) listener();
  }, 1000);
  return () => {
    listeners.delete(onTick);
    if (listeners.size === 0 && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

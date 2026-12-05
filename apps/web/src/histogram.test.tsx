// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Bucket } from './explorer-model';
import { Histogram } from './Histogram';

afterEach(cleanup);

const bucket = (hour: string, over: Partial<Bucket> = {}): Bucket => ({
  t: `2026-06-01T${hour}:00.000Z`,
  total: 0,
  delivered: 0,
  recovered: 0,
  pending: 0,
  failed: 0,
  cancelled: 0,
  none: 0,
  ...over,
});
const buckets = [
  bucket('10:00', { total: 4, delivered: 4 }),
  bucket('10:30', { total: 5, delivered: 3, recovered: 1, failed: 1 }),
  bucket('11:00', { total: 2, delivered: 2 }),
  bucket('11:30'),
];

const bar = (bars: HTMLElement[], i: number): HTMLElement => {
  const found = bars[i];
  if (found === undefined) throw new Error(`no bar ${String(i)}`);
  return found;
};

const setup = (over: Partial<Parameters<typeof Histogram>[0]> = {}) => {
  const onBrush = vi.fn();
  const onZoom = vi.fn();
  render(
    <Histogram
      buckets={buckets}
      bucketSeconds={1800}
      brush={undefined}
      onBrush={onBrush}
      onZoom={onZoom}
      {...over}
    />,
  );
  return { onBrush, onZoom, bars: screen.getAllByTitle(/events?/) };
};

describe('Histogram', () => {
  it('has a bar per bucket, and each says what it holds', () => {
    const { bars } = setup();
    expect(bars).toHaveLength(4);
    expect(bars[1]?.getAttribute('title')).toMatch(/5 events, 3 delivered, 1 recovered, 1 failed/);
    expect(bars[3]?.getAttribute('title')).toMatch(/0 events/);
  });

  it('describes the whole chart for a screen reader', () => {
    setup();
    expect(screen.getByRole('img', { name: /11 events/ })).toBeTruthy();
  });

  it('selects the dragged buckets', () => {
    const { bars, onBrush } = setup();
    fireEvent.pointerDown(bar(bars, 1));
    fireEvent.pointerEnter(bar(bars, 2));
    fireEvent.pointerUp(bar(bars, 2));
    expect(onBrush).toHaveBeenCalledOnce();
    expect(onBrush).toHaveBeenCalledWith({
      from: '2026-06-01T10:30:00.000Z',
      to: '2026-06-01T11:30:00.000Z',
    });
  });

  it('selects one bucket on a plain click', () => {
    const { bars, onBrush } = setup();
    fireEvent.pointerDown(bar(bars, 0));
    fireEvent.pointerUp(bar(bars, 0));
    expect(onBrush).toHaveBeenCalledWith({
      from: '2026-06-01T10:00:00.000Z',
      to: '2026-06-01T10:30:00.000Z',
    });
  });

  it('does nothing when the pointer only passes over', () => {
    const { bars, onBrush } = setup();
    fireEvent.pointerEnter(bar(bars, 1));
    fireEvent.pointerUp(bar(bars, 1));
    expect(onBrush).not.toHaveBeenCalled();
  });

  it('says how many events are selected and offers to zoom in or clear', async () => {
    const brush = { from: '2026-06-01T10:30:00.000Z', to: '2026-06-01T11:30:00.000Z' };
    const { onBrush, onZoom } = setup({ brush });
    expect(screen.getByText(/7 events selected/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(onZoom).toHaveBeenCalledWith(brush);
    await userEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(onBrush).toHaveBeenCalledWith(undefined);
  });

  it('shows no selection bar when nothing is selected', () => {
    setup();
    expect(screen.queryByRole('button', { name: 'Zoom in' })).toBeNull();
  });
});

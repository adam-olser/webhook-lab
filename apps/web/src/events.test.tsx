// @vitest-environment jsdom
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { json, source, S1, useEventsHarness, row } from './events-harness';

const h = useEventsHarness();
const { renderEvents, last, at, firstRowTexts, params } = h;

describe('Events table', () => {
  it('shows type, source, what became of the delivery and when it arrived', async () => {
    renderEvents();
    const table = within(await screen.findByRole('table'));
    expect(await table.findByText('qr.failed')).toBeTruthy();
    expect(table.getByText('Delivered, 1 attempt')).toBeTruthy();
    expect(table.getByText('Recovered, 3 attempts')).toBeTruthy();
    expect(table.getByText('Failed, 8 attempts')).toBeTruthy();
    expect(table.getByText(/Retrying/)).toBeTruthy();
    expect(table.getByText('no type')).toBeTruthy();
    expect(table.getAllByText('qr-studio').length).toBeGreaterThan(0);
    expect(table.getByText('demo')).toBeTruthy();
  });

  it('opens the detail beside the table instead of over it', async () => {
    renderEvents();
    await userEvent.click(at(await firstRowTexts(), 0));
    const pane = await screen.findByRole('complementary', { name: 'Event detail' });
    expect(await within(pane).findByText('req-1')).toBeTruthy();
    expect(screen.getByRole('table')).toBeTruthy();
    expect(document.querySelector('.backdrop')).toBeNull();
  });

  it('closes the detail on Escape', async () => {
    renderEvents();
    await userEvent.click(at(await firstRowTexts(), 0));
    await screen.findByRole('complementary', { name: 'Event detail' });
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('complementary', { name: 'Event detail' })).toBeNull();
  });
});

describe('Events explorer', () => {
  it('asks for the last 24 hours, for the list, the chart and the filters alike', async () => {
    renderEvents();
    await screen.findByRole('table');
    for (const path of ['/events?', '/events/histogram?', '/events/facets?']) {
      const q = params(last(path));
      expect(q.get('from')).toBe('2026-05-31T12:00:00.000Z');
      expect(q.has('to')).toBe(false);
      expect(q.has('types')).toBe(false);
    }
  });

  it('changes the window with the range buttons', async () => {
    renderEvents();
    await screen.findByRole('table');
    await userEvent.click(screen.getByRole('button', { name: '6h' }));
    await vi.waitFor(() => {
      expect(params(last('/events?')).get('from')).toBe('2026-06-01T06:00:00.000Z');
    });
    expect(params(last('/events/histogram?')).get('from')).toBe('2026-06-01T06:00:00.000Z');
    expect(screen.getByRole('button', { name: '6h' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('narrows the list, the chart and the counts when a filter is ticked, and shows a chip', async () => {
    renderEvents();
    await screen.findByRole('table');
    const types = within(await screen.findByRole('group', { name: 'Type' }));
    await userEvent.click(types.getByRole('checkbox', { name: /qr\.failed/ }));
    await vi.waitFor(() => {
      expect(params(last('/events?')).getAll('types')).toEqual(['qr.failed']);
    });
    expect(params(last('/events/histogram?')).getAll('types')).toEqual(['qr.failed']);
    expect(params(last('/events/facets?')).getAll('types')).toEqual(['qr.failed']);
    expect(screen.getByRole('button', { name: 'Remove type: qr.failed' })).toBeTruthy();
  });

  it('drops a filter again from its chip', async () => {
    renderEvents();
    await screen.findByRole('table');
    const sourcesGroup = within(await screen.findByRole('group', { name: 'Source' }));
    await userEvent.click(sourcesGroup.getByRole('checkbox', { name: /qr-studio/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove source: qr-studio' }));
    await vi.waitFor(() => {
      expect(params(last('/events?')).has('sourceIds')).toBe(false);
    });
    expect(screen.queryByRole('button', { name: /Remove source/ })).toBeNull();
  });

  it('filters the list and the counts, not the chart, to a range picked on the chart', async () => {
    renderEvents();
    await screen.findByRole('table');
    const bars = await screen.findAllByTitle(/events?/);
    fireEvent.pointerDown(at(bars, 1));
    fireEvent.pointerEnter(at(bars, 2));
    fireEvent.pointerUp(at(bars, 2));
    await vi.waitFor(() => {
      expect(params(last('/events?')).get('from')).toBe('2026-06-01T11:00:00.000Z');
    });
    expect(params(last('/events?')).get('to')).toBe('2026-06-01T12:00:00.000Z');
    expect(params(last('/events/facets?')).get('to')).toBe('2026-06-01T12:00:00.000Z');
    expect(params(last('/events/histogram?')).has('to')).toBe(false);
    expect(await screen.findByText(/6 events selected/)).toBeTruthy();
  });

  it('makes a picked range the chart range on Zoom in, and goes back from its chip', async () => {
    renderEvents();
    await screen.findByRole('table');
    const bars = await screen.findAllByTitle(/events?/);
    fireEvent.pointerDown(at(bars, 0));
    fireEvent.pointerUp(at(bars, 0));
    await userEvent.click(await screen.findByRole('button', { name: 'Zoom in' }));
    await vi.waitFor(() => {
      expect(params(last('/events/histogram?')).get('from')).toBe('2026-06-01T10:30:00.000Z');
    });
    expect(params(last('/events/histogram?')).get('to')).toBe('2026-06-01T11:00:00.000Z');
    await userEvent.click(screen.getByRole('button', { name: 'Back to the last 24 hours' }));
    await vi.waitFor(() => {
      expect(params(last('/events/histogram?')).get('from')).toBe('2026-05-31T12:00:00.000Z');
    });
  });

  const quiet = (sources: unknown[], everReceived: boolean) =>
    vi.mocked(fetch).mockImplementation((url) => {
      const u = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
      // The unfiltered "has this account ever received an event" probe still finds one; the range does not.
      if (u.includes('/events?limit=1') && !u.includes('from='))
        return json({
          items: everReceived ? [row('e9', S1, 'qr.generated')] : [],
          nextCursor: null,
        });
      if (u.includes('/events?')) return json({ items: [], nextCursor: null });
      if (u.includes('/sources')) return json({ items: sources, nextCursor: null });
      if (u.includes('/endpoints')) return json({ items: [], nextCursor: null });
      if (u.includes('/histogram'))
        return json({ from: '', to: '', bucketSeconds: 1800, buckets: [] });
      return json({ types: [], sources: [], results: [] });
    });

  it('says when nothing matches, and that a longer range may help', async () => {
    quiet([source(S1, 'qr-studio')], true);
    renderEvents();
    expect(await screen.findByText(/No events match/)).toBeTruthy();
    expect(screen.queryByText('Nothing received yet')).toBeNull();
  });

  it('shows the first steps only for an account that has never received an event', async () => {
    quiet([], false);
    renderEvents();
    expect(await screen.findByText('Nothing received yet')).toBeTruthy();
  });
});

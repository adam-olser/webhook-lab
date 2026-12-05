// @vitest-environment jsdom
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { useEventsHarness } from './events-harness';

const h = useEventsHarness();
const { renderEvents, last, at, firstRowTexts, params } = h;

describe('Events: state in the address', () => {
  it('reads the range and the filters from the address, and shows them as chosen', async () => {
    window.history.replaceState(null, '', '/events?period=6h&type=qr.failed&result=failed');
    renderEvents();
    await screen.findByRole('table');
    for (const path of ['/events?', '/events/histogram?', '/events/facets?']) {
      const q = params(last(path));
      expect(q.get('from')).toBe('2026-06-01T06:00:00.000Z');
      expect(q.getAll('types')).toEqual(['qr.failed']);
      expect(q.getAll('results')).toEqual(['failed']);
    }
    expect(screen.getByRole('button', { name: 'Remove type: qr.failed' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '6h' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('writes a ticked filter to the address, replacing the entry instead of adding one', async () => {
    renderEvents();
    const before = window.history.length;
    const types = within(await screen.findByRole('group', { name: 'Type' }));
    await userEvent.click(types.getByRole('checkbox', { name: /qr\.failed/ }));
    expect(window.location.search).toBe('?type=qr.failed');
    expect(window.history.length).toBe(before);
    await userEvent.click(screen.getByRole('button', { name: 'Remove type: qr.failed' }));
    expect(window.location.search).toBe('');
  });

  it('writes the period, and leaves the default out', async () => {
    renderEvents();
    await screen.findByRole('table');
    await userEvent.click(screen.getByRole('button', { name: '7d' }));
    expect(window.location.search).toBe('?period=7d');
    await userEvent.click(screen.getByRole('button', { name: '24h' }));
    expect(window.location.search).toBe('');
  });

  it('writes a zoomed range as start and end', async () => {
    renderEvents();
    const bars = await screen.findAllByTitle(/events?/);
    fireEvent.pointerDown(at(bars, 0));
    fireEvent.pointerUp(at(bars, 0));
    await userEvent.click(await screen.findByRole('button', { name: 'Zoom in' }));
    expect(window.location.search).toBe(
      '?start=2026-06-01T10:30:00.000Z&end=2026-06-01T11:00:00.000Z',
    );
  });

  it('opens an event at its own address, keeps the filters, and closes back to the list', async () => {
    window.history.replaceState(null, '', '/events?type=qr.generated');
    renderEvents();
    await userEvent.click(at(await firstRowTexts(), 0));
    expect(window.location.pathname).toBe('/events/e1aaaaaa-1');
    expect(window.location.search).toBe('?type=qr.generated');
    expect(await screen.findByRole('complementary', { name: 'Event detail' })).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    expect(window.location.pathname).toBe('/events');
    expect(window.location.search).toBe('?type=qr.generated');
    expect(screen.queryByRole('complementary', { name: 'Event detail' })).toBeNull();
  });

  it('opens the event a shared address names, beside the list', async () => {
    window.history.replaceState(null, '', '/events/e1aaaaaa-1');
    renderEvents();
    const pane = await screen.findByRole('complementary', { name: 'Event detail' });
    expect(await within(pane).findByText('req-1')).toBeTruthy();
    expect(await screen.findByRole('table')).toBeTruthy();
  });
});

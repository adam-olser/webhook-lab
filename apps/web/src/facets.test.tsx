// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Facets } from './Facets';

afterEach(cleanup);

const facets = {
  types: [
    { value: 'qr.generated', count: 1204 },
    { value: 'qr.failed', count: 38 },
  ],
  sources: [{ value: 's1', count: 1251 }],
  results: [
    { value: 'delivered' as const, count: 1102 },
    { value: 'recovered' as const, count: 64 },
  ],
};
const none = { types: [], sourceIds: [], results: [] };
const names = new Map([['s1', 'qr-studio']]);

const setup = (selection: Parameters<typeof Facets>[0]['selection'] = none, data = facets) => {
  const onToggle = vi.fn();
  const onClear = vi.fn();
  render(
    <Facets
      facets={data}
      selection={selection}
      sourceNames={names}
      onToggle={onToggle}
      onClear={onClear}
    />,
  );
  return { onToggle, onClear };
};
const isChecked = (el: HTMLElement) => el instanceof HTMLInputElement && el.checked;
const group = (name: string) => within(screen.getByRole('group', { name }));

describe('Facets', () => {
  it('lists the values of each group with their counts, sources by name', () => {
    setup();
    expect(group('Type').getByRole('checkbox', { name: /qr\.generated/ })).toBeTruthy();
    expect(group('Type').getByText('1,204')).toBeTruthy();
    expect(group('Source').getByRole('checkbox', { name: /qr-studio/ })).toBeTruthy();
    expect(
      group('Delivery result').getByRole('checkbox', { name: /Recovered after a retry/ }),
    ).toBeTruthy();
  });

  it('reports which value of which group was toggled', async () => {
    const { onToggle } = setup();
    await userEvent.click(group('Type').getByRole('checkbox', { name: /qr\.failed/ }));
    await userEvent.click(group('Source').getByRole('checkbox', { name: /qr-studio/ }));
    await userEvent.click(group('Delivery result').getByRole('checkbox', { name: /Delivered/ }));
    expect(onToggle.mock.calls).toEqual([
      ['types', 'qr.failed'],
      ['sourceIds', 's1'],
      ['results', 'delivered'],
    ]);
  });

  it('shows the current choice as checked, even when it now counts nothing', () => {
    setup({ types: ['qr.failed', 'abuse.ip_blocked'], sourceIds: [], results: [] });
    const types = group('Type');
    expect(isChecked(types.getByRole('checkbox', { name: /qr\.failed/ }))).toBe(true);
    expect(isChecked(types.getByRole('checkbox', { name: /qr\.generated/ }))).toBe(false);
    expect(isChecked(types.getByRole('checkbox', { name: /abuse\.ip_blocked\s*0/ }))).toBe(true);
  });

  it('offers to clear everything only when something is chosen', async () => {
    const first = setup();
    expect(screen.queryByRole('button', { name: 'Clear all filters' })).toBeNull();
    cleanup();
    const second = setup({ types: ['qr.failed'], sourceIds: [], results: [] });
    await userEvent.click(screen.getByRole('button', { name: 'Clear all filters' }));
    expect(second.onClear).toHaveBeenCalledOnce();
    expect(first.onClear).not.toHaveBeenCalled();
  });
});

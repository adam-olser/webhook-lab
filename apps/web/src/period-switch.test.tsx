// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PeriodSwitch } from './PeriodSwitch';

afterEach(cleanup);

const renderIt = () => {
  const onPick = vi.fn();
  const onRange = vi.fn();
  render(<PeriodSwitch view={{ window: '24h' }} onPick={onPick} onRange={onRange} />);
  return { onPick, onRange };
};
const open = () => userEvent.click(screen.getByText('Custom'));
const fill = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};

describe('PeriodSwitch', () => {
  it('picks a period with one click, and shows which is current', async () => {
    const { onPick } = renderIt();
    expect(screen.getByRole('button', { name: '24h' }).getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: '6h' }));
    expect(onPick).toHaveBeenCalledWith('6h');
  });

  it('takes an exact range from two times, in the order they are given', async () => {
    const { onRange } = renderIt();
    await open();
    fill('From', '2026-06-01T10:00');
    fill('To', '2026-06-01T11:30');
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onRange).toHaveBeenCalledWith({
      from: new Date('2026-06-01T10:00').toISOString(),
      to: new Date('2026-06-01T11:30').toISOString(),
    });
  });

  it('does not apply an empty range, or one that ends before it starts', async () => {
    const { onRange } = renderIt();
    await open();
    const apply = screen.getByRole('button', { name: 'Apply' });
    expect(apply.hasAttribute('disabled')).toBe(true);
    fill('From', '2026-06-01T12:00');
    fill('To', '2026-06-01T11:00');
    expect(apply.hasAttribute('disabled')).toBe(true);
    await userEvent.click(apply);
    expect(onRange).not.toHaveBeenCalled();
  });
});

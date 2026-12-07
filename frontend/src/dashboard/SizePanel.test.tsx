// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SizePanel } from './SizePanel';
import type { DashboardSize2 } from './spec2';

afterEach(() => {
  cleanup();
});

function setup(size: DashboardSize2) {
  const onChange = vi.fn();
  render(<SizePanel size={size} onChange={onChange} />);
  return { onChange };
}

function changeMode(mode: DashboardSize2['mode']) {
  fireEvent.change(screen.getByLabelText('Size mode'), {
    target: { value: mode },
  });
}

describe('SizePanel', () => {
  it('renders fixed dimensions and emits rounded, clamped integers', () => {
    const { onChange } = setup({ mode: 'fixed', w: 1200, h: 800 });

    const select = screen.getByLabelText('Size mode') as HTMLSelectElement;
    const width = screen.getByLabelText('Width') as HTMLInputElement;
    const height = screen.getByLabelText('Height') as HTMLInputElement;

    expect(select.value).toBe('fixed');
    expect(
      Array.from(select.options).map((option) => [
        option.value,
        option.text,
      ]),
    ).toEqual([
      ['fixed', 'Fixed size'],
      ['range', 'Range'],
      ['automatic', 'Automatic'],
    ]);
    expect(width.type).toBe('number');
    expect(height.type).toBe('number');
    expect(width.value).toBe('1200');
    expect(height.value).toBe('800');
    expect(screen.queryByLabelText('Min width')).toBeNull();

    fireEvent.change(width, { target: { value: '12.6' } });
    expect(width.value).toBe('12.6');
    expect(onChange).toHaveBeenLastCalledWith({
      mode: 'fixed',
      w: 13,
      h: 800,
    });

    fireEvent.change(height, { target: { value: '0' } });
    expect(height.value).toBe('0');
    expect(onChange).toHaveBeenLastCalledWith({
      mode: 'fixed',
      w: 1200,
      h: 1,
    });

    expect(onChange).toHaveBeenCalledTimes(2);
    fireEvent.change(width, { target: { value: '' } });
    expect(width.value).toBe('');
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('renders range dimensions and removes empty minimum or maximum values', () => {
    const { onChange } = setup({
      mode: 'range',
      minW: 100,
      minH: 200,
      maxW: 1000,
      maxH: 2000,
    });

    const minWidth = screen.getByLabelText('Min width') as HTMLInputElement;
    const minHeight = screen.getByLabelText('Min height') as HTMLInputElement;
    const maxWidth = screen.getByLabelText('Max width') as HTMLInputElement;
    const maxHeight = screen.getByLabelText('Max height') as HTMLInputElement;

    expect(minWidth.value).toBe('100');
    expect(minHeight.value).toBe('200');
    expect(maxWidth.value).toBe('1000');
    expect(maxHeight.value).toBe('2000');
    expect(screen.queryByLabelText('Width')).toBeNull();

    fireEvent.change(minWidth, { target: { value: '4.6' } });
    expect(minWidth.value).toBe('4.6');
    expect(onChange).toHaveBeenLastCalledWith({
      mode: 'range',
      minW: 5,
      minH: 200,
      maxW: 1000,
      maxH: 2000,
    });

    fireEvent.change(maxWidth, { target: { value: '' } });
    expect(maxWidth.value).toBe('');

    const emitted = onChange.mock.calls[1][0] as DashboardSize2;
    expect(emitted).toEqual({
      mode: 'range',
      minW: 100,
      minH: 200,
      maxH: 2000,
    });
    expect(emitted.maxW).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(emitted, 'maxW')).toBe(false);
  });

  it('renders only the explanatory text for automatic sizing', () => {
    setup({ mode: 'automatic' });

    const select = screen.getByLabelText('Size mode') as HTMLSelectElement;
    expect(select.value).toBe('automatic');
    expect(screen.getByText('Fills the window')).toBeTruthy();
    expect(screen.queryAllByRole('spinbutton')).toHaveLength(0);
  });

  it('synchronizes drafts with external controlled value changes', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <SizePanel size={{ mode: 'fixed', w: 100, h: 200 }} onChange={onChange} />,
    );
    const width = screen.getByLabelText('Width') as HTMLInputElement;

    rerender(
      <SizePanel size={{ mode: 'fixed', w: 750, h: 200 }} onChange={onChange} />,
    );

    expect(width.value).toBe('750');
  });

  describe('mode conversions', () => {
    it('copies fixed dimensions into both range bounds', () => {
      const { onChange } = setup({ mode: 'fixed', w: 1200, h: 800 });

      changeMode('range');

      expect(onChange).toHaveBeenCalledWith({
        mode: 'range',
        minW: 1200,
        maxW: 1200,
        minH: 800,
        maxH: 800,
      });
    });

    it('prefers range maxima and falls back to minima for fixed dimensions', () => {
      const { onChange } = setup({
        mode: 'range',
        minW: 250,
        minH: 400,
        maxW: 1800,
      });

      changeMode('fixed');

      expect(onChange).toHaveBeenCalledWith({
        mode: 'fixed',
        w: 1800,
        h: 400,
      });
    });

    it('uses 1000 for missing range dimensions when converting to fixed', () => {
      const { onChange } = setup({ mode: 'range' });

      changeMode('fixed');

      expect(onChange).toHaveBeenCalledWith({
        mode: 'fixed',
        w: 1000,
        h: 1000,
      });
    });

    it('discards all dimensions when converting to automatic', () => {
      const { onChange } = setup({
        mode: 'range',
        minW: 200,
        maxW: 1600,
        minH: 300,
        maxH: 900,
      });

      changeMode('automatic');

      expect(onChange).toHaveBeenCalledWith({ mode: 'automatic' });
    });

    it('uses fixed defaults when converting from automatic to fixed', () => {
      const { onChange } = setup({ mode: 'automatic' });

      changeMode('fixed');

      expect(onChange).toHaveBeenCalledWith({
        mode: 'fixed',
        w: 1000,
        h: 1000,
      });
    });

    it('creates an unbounded range when converting from automatic', () => {
      const { onChange } = setup({ mode: 'automatic' });

      changeMode('range');

      expect(onChange).toHaveBeenCalledWith({ mode: 'range' });
    });
  });
});

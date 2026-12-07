// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SetDialog } from './SetDialog';

describe('SetDialog tabs', () => {
  it('saves a Top 3 by SUM(Sales) set definition', () => {
    const onSave = vi.fn();
    render(<SetDialog field="Sub-Category" members={['A', 'B']} measures={['Sales', 'Profit']} onSave={onSave} onClose={() => undefined} />);
    fireEvent.click(screen.getByTestId('set-tab-top'));
    fireEvent.change(screen.getByTestId('set-top-n'), { target: { value: '3' } });
    fireEvent.click(screen.getByTestId('set-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ field: 'Sub-Category', members: [], top: { n: 3, by: { field: 'Sales', agg: 'SUM' }, direction: 'top' } }),
    );
  });
  it('saves a condition set and lists members in a scrolling box', () => {
    const onSave = vi.fn();
    render(<SetDialog field="Sub-Category" members={['A', 'B']} measures={['Sales']} initial={{ name: 'S', field: 'Sub-Category', members: [], condition: 'SUM([Sales]) > 1000' }} onSave={onSave} onClose={() => undefined} />);
    expect(screen.getByTestId('set-tab-condition')).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByTestId('set-save'));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ condition: 'SUM([Sales]) > 1000', top: null }));
    fireEvent.click(screen.getByTestId('set-tab-general'));
    expect(screen.getByTestId('set-members')).toHaveStyle({ overflowY: 'auto' });
  });
});

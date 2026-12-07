// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SortDialog } from './SortDialog';
import type { Pill } from '../types';

afterEach(cleanup);
const sales = { field: 'Sales', agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null } as Pill;

it('an inner dimension sorted by field chooses Nested or Non-nested', () => {
  const onApply = vi.fn();
  render(<SortDialog field="Category" members={['A', 'B']} measures={[{ label: 'SUM(Sales)', pill: sales }]} value={null} parents={['Region']} onApply={onApply} onClose={vi.fn()} />);
  fireEvent.click(screen.getByTestId('so-field'));
  expect((screen.getByTestId('so-nested') as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByTestId('so-non-nested'));
  fireEvent.click(screen.getByTestId('so-desc'));
  fireEvent.click(screen.getByTestId('so-apply'));
  expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ field: 'Category', by: 'field', direction: 'desc', nested: false }));
});

it('the choice only shows for an inner dimension, and an outer one sends no flag', () => {
  const onApply = vi.fn();
  render(<SortDialog field="Region" members={['A']} measures={[{ label: 'SUM(Sales)', pill: sales }]} value={null} onApply={onApply} onClose={vi.fn()} />);
  fireEvent.click(screen.getByTestId('so-field'));
  expect(screen.queryByTestId('so-nested')).toBeNull();
  fireEvent.click(screen.getByTestId('so-apply'));
  expect(onApply.mock.calls[0][0]).not.toHaveProperty('nested');
});

it('manual members can be dragged into a new order', () => {
  const onApply = vi.fn();
  render(<SortDialog field="Category" members={['A', 'B', 'C']} measures={[]} value={null} onApply={onApply} onClose={vi.fn()} />);
  fireEvent.click(screen.getByTestId('so-manual'));
  fireEvent.dragStart(screen.getByTestId('so-item-A'));
  fireEvent.drop(screen.getByTestId('so-item-C'));
  fireEvent.click(screen.getByTestId('so-apply'));
  expect(onApply.mock.calls[0][0].order).toEqual(['B', 'C', 'A']);
});

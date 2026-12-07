// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CombinedSetDialog } from './CombinedSetDialog';
import { useStore } from '../store';
import { emptyWorkbook } from '../types';

afterEach(cleanup);
beforeEach(() => {
  const workbook = emptyWorkbook('T');
  workbook.datasources = [
    {
      id: 'ds',
      name: 'D',
      sets: [
        { name: 'A', field: 'Region', members: ['East'] },
        { name: 'Pair', fields: ['Region', 'Category'], tuples: [['East', 'Tech'], ['West', 'Tech']], exclude: false },
      ],
    } as never,
  ];
  useStore.setState({ workbook, past: [], future: [], saved: true });
});

const sets = () => useStore.getState().workbook.datasources[0].sets!;

it('edits a combined-field set: out of the combinations, dropping one', () => {
  const onClose = vi.fn();
  render(<CombinedSetDialog datasource="ds" edit="Pair" onClose={onClose} />);
  fireEvent.click(screen.getByTestId('tupleset-out'));
  fireEvent.click(screen.getByTestId('tupleset-item-1'));
  fireEvent.click(screen.getByTestId('combined-set-ok'));
  expect(sets()[1]).toMatchObject({ name: 'Pair', exclude: true, tuples: [['East', 'Tech']], fields: ['Region', 'Category'] });
  expect(onClose).toHaveBeenCalled();
});

it('creates a combined set from two sets (difference) with the contract shape', () => {
  render(<CombinedSetDialog datasource="ds" seed="A" onClose={vi.fn()} />);
  fireEvent.click(screen.getByTestId('combine-op-except'));
  expect((screen.getByTestId('combined-set-ok') as HTMLButtonElement).disabled).toBe(true); // needs two sets
  fireEvent.click(screen.getByTestId('combine-set-Pair'));
  fireEvent.change(screen.getByTestId('combined-set-name'), { target: { value: 'C' } });
  fireEvent.click(screen.getByTestId('combined-set-ok'));
  expect(sets()[2]).toEqual({ name: 'C', combine: { op: 'except', sets: ['A', 'Pair'] } });
});

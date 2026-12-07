// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TuplesFilterDialog } from './TuplesFilterDialog';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook, pillFor } from '../types';
import { tupleFilter } from '../viz/tuples';

afterEach(cleanup);
beforeEach(() => {
  const workbook = emptyWorkbook('T');
  workbook.datasources = [{ id: 'ds', name: 'D' }];
  const sheet = emptySheet('ds');
  sheet.filters = [tupleFilter({ tuples: [{ Region: 'East', Category: 'Tech' }, { Region: 'West', Category: 'Tech' }] }, true)!];
  workbook.sheets['Sheet 1'] = sheet;
  workbook.order = ['Sheet 1'];
  useStore.setState({ workbook, activeTab: 'Sheet 1', past: [], future: [], saved: true });
  void pillFor;
});

it('switches Keep only / Exclude, drops unticked combinations, and removes the filter', () => {
  const onClose = vi.fn();
  render(<TuplesFilterDialog filterIndex={0} onClose={onClose} />);
  fireEvent.click(screen.getByTestId('tuples-keep'));
  fireEvent.click(screen.getByTestId('tuples-item-1'));
  fireEvent.click(screen.getByTestId('tuples-ok'));
  const f = useStore.getState().workbook.sheets['Sheet 1'].filters[0];
  expect(f.exclude).toBe(false);
  expect(f.tuples).toEqual([['East', 'Tech']]);
  expect(onClose).toHaveBeenCalled();
  cleanup();
  render(<TuplesFilterDialog filterIndex={0} onClose={onClose} />);
  fireEvent.click(screen.getByTestId('tuples-remove'));
  expect(useStore.getState().workbook.sheets['Sheet 1'].filters).toHaveLength(0);
});

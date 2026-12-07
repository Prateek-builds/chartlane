// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runQuery } from '../api';
import { fetchFilterValues } from '../authoringApi';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook, MEASURE_NAMES } from '../types';
import type { Filter, Pill } from '../types';
import { clearFilterCardValueCache, FilterCard } from './FilterCard';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, runQuery: vi.fn() };
});

vi.mock('../authoringApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../authoringApi')>();
  return { ...actual, fetchFilterValues: vi.fn() };
});

const mockedRunQuery = vi.mocked(runQuery);
const mockedFetchFilterValues = vi.mocked(fetchFilterValues);

function measurePill(field: string): Pill {
  return {
    field,
    agg: 'SUM',
    discrete: false,
    date: null,
    tableCalc: null,
    alias: null,
  };
}

const measureNamesFilter: Filter = {
  field: {
    field: MEASURE_NAMES,
    agg: 'NONE',
    discrete: true,
    date: null,
    tableCalc: null,
    alias: null,
  },
  kind: 'categorical',
  context: false,
  values: ['SUM(Sales)', 'SUM(Profit)'],
  exclude: false,
  show: true,
  mode: 'multi',
  // Exercise the relevant-values path as well: it must remain local for the
  // Measure Names pseudo field.
  onlyRelevant: true,
};

beforeEach(() => {
  cleanup();
  clearFilterCardValueCache();
  mockedRunQuery.mockReset();
  mockedFetchFilterValues.mockReset();

  const workbook = emptyWorkbook('Measure Names filter card');
  workbook.datasources = [{ id: 'ds', name: 'Data' }];
  workbook.sheets['Sheet 1'] = {
    ...emptySheet('ds'),
    title: 'Sheet 1',
    measureValues: [measurePill('Sales'), measurePill('Profit')],
    filters: [measureNamesFilter],
  };
  workbook.order = ['Sheet 1'];

  useStore.setState({
    workbook,
    activeTab: 'Sheet 1',
    parameterValues: {},
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('FilterCard Measure Names domain', () => {
  it('uses measureValues labels without fetching and updates the selection', () => {
    const updateFilter = vi.spyOn(useStore.getState(), 'updateFilter');

    render(<FilterCard filter={measureNamesFilter} index={0} />);

    const sales = screen.getByTestId(
      'filter-card-SUM(Sales)',
    ) as HTMLInputElement;
    const profit = screen.getByTestId(
      'filter-card-SUM(Profit)',
    ) as HTMLInputElement;

    expect(sales.checked).toBe(true);
    expect(profit.checked).toBe(true);
    expect(screen.getByText('SUM(Sales)')).toBeTruthy();
    expect(screen.getByText('SUM(Profit)')).toBeTruthy();
    expect(mockedRunQuery).not.toHaveBeenCalled();
    expect(mockedFetchFilterValues).not.toHaveBeenCalled();

    fireEvent.click(profit);

    expect(updateFilter).toHaveBeenCalledTimes(1);
    // Measure Names retains the categorical checklist semantics. toggleValue
    // uses its compact exclusion representation here: excluding SUM(Profit)
    // leaves SUM(Sales) as the only included label in this two-member domain.
    expect(updateFilter).toHaveBeenCalledWith(
      0,
      expect.objectContaining({
        values: ['SUM(Profit)'],
        exclude: true,
      }),
    );

    const next = updateFilter.mock.calls[0][1];
    const selected = new Set(
      (next.values ?? [])
        .filter((value) => value !== null)
        .map((value) => String(value)),
    );
    const includedLabels = ['SUM(Sales)', 'SUM(Profit)'].filter((label) =>
      next.exclude ? !selected.has(label) : selected.has(label),
    );
    expect(includedLabels).toEqual(['SUM(Sales)']);
    expect(mockedRunQuery).not.toHaveBeenCalled();
    expect(mockedFetchFilterValues).not.toHaveBeenCalled();
  });
});

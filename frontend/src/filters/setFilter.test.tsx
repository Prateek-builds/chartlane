// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchFilterValues } from '../authoringApi';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { Filter, Pill } from '../types';
import { clearFilterCardValueCache, FilterCard } from './FilterCard';

vi.mock('../authoringApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../authoringApi')>();
  return { ...actual, fetchFilterValues: vi.fn() };
});

const mockedFetchFilterValues = vi.mocked(fetchFilterValues);

const setPill: Pill = {
  field: 'West Set',
  agg: 'NONE',
  discrete: true,
  date: null,
  tableCalc: null,
  alias: null,
};

const setFilter: Filter = {
  field: setPill,
  kind: 'categorical',
  context: false,
  values: [],
  exclude: false,
  show: true,
  mode: 'multi',
  // Exercise the authoring-API domain loader used for relevant set members.
  onlyRelevant: true,
};

beforeEach(() => {
  cleanup();
  clearFilterCardValueCache();
  mockedFetchFilterValues.mockReset();
  mockedFetchFilterValues.mockResolvedValue({
    values: ['In', 'Out'],
    hasNull: false,
    truncated: false,
  });

  const workbook = emptyWorkbook('Set filter card');
  workbook.datasources = [
    {
      id: 'ds',
      name: 'Data',
      sets: [
        {
          name: 'West Set',
          field: 'Region',
          members: ['West'],
          exclude: false,
        },
      ],
    },
  ];
  workbook.sheets['Sheet 1'] = {
    ...emptySheet('ds'),
    title: 'Sheet 1',
    filters: [setFilter],
  };
  workbook.order = ['Sheet 1'];

  useStore.setState({
    workbook,
    activeTab: 'Sheet 1',
    parameterValues: {},
  });
});

afterEach(cleanup);

describe('FilterCard set domain', () => {
  it('lists In and Out and updates the real store when In is toggled', async () => {
    render(<FilterCard filter={setFilter} index={0} />);

    expect(await screen.findByTestId('filter-card-In')).toBeTruthy();
    expect(screen.getByTestId('filter-card-Out')).toBeTruthy();
    expect(mockedFetchFilterValues).toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('filter-card-In'));

    await waitFor(() => {
      expect(
        useStore.getState().workbook.sheets['Sheet 1'].filters[0].values,
      ).toEqual(['In']);
    });
  });
});

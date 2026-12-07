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
import { runQuery } from '../api';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type {
  Filter,
  Pill,
  QueryResult,
  ScalarValue,
  Workbook,
} from '../types';
import {
  clearFilterCardValueCache,
  FilterCard,
  FilterCards,
} from './FilterCard';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, runQuery: vi.fn() };
});

const mockedRunQuery = vi.mocked(runQuery);
let workbook: Workbook;

function pill(field: string, discrete = true): Pill {
  return {
    field,
    agg: discrete ? 'NONE' : 'SUM',
    discrete,
    date: null,
    tableCalc: null,
    alias: null,
  };
}

function categorical(values: ScalarValue[] = ['East']): Filter {
  return {
    field: pill('Region'),
    kind: 'categorical',
    context: false,
    values: [...values],
    exclude: false,
    show: true,
  };
}

function queryResult(values: ScalarValue[]): QueryResult {
  return {
    columns: [],
    rows: values.map((value) => [value]),
    measureNames: [],
    totals: { grand: [], sub: [] },
    sql: '',
    ms: 0,
    warnings: [],
  };
}

function installFilters(filters: Filter[]): void {
  workbook.sheets['Sheet 1'] = {
    ...workbook.sheets['Sheet 1'],
    filters,
  };
  useStore.setState({ workbook });
}

beforeEach(() => {
  cleanup();
  clearFilterCardValueCache();
  mockedRunQuery.mockReset();

  workbook = emptyWorkbook('Filter cards');
  workbook.datasources = [{ id: 'ds', name: 'Data' }];
  workbook.sheets['Sheet 1'] = {
    ...emptySheet('ds'),
    title: 'Sheet 1',
  };
  workbook.order = ['Sheet 1'];
  useStore.setState({
    workbook,
    activeTab: 'Sheet 1',
    parameterValues: {},
  });
});

afterEach(cleanup);

describe('FilterCard', () => {
  it('loads and caches categorical values and toggles a checklist value', async () => {
    const filter = categorical(['East']);
    installFilters([filter]);
    mockedRunQuery.mockResolvedValue(queryResult(['East', 'West']));

    render(<FilterCard filter={filter} index={0} />);
    expect(await screen.findByTestId('filter-card-West')).toBeTruthy();
    expect(screen.getByTestId('filter-card-(All)')).toBeTruthy();
    expect(screen.getByTestId('filter-card').textContent).toContain('Region');

    fireEvent.click(screen.getByTestId('filter-card-West'));
    await waitFor(() => {
      expect(
        useStore.getState().workbook.sheets['Sheet 1'].filters[0].values,
      ).toEqual(['East', 'West']);
    });
    expect(mockedRunQuery).toHaveBeenCalledTimes(1);

    cleanup();
    render(<FilterCard filter={filter} index={0} />);
    expect(await screen.findByTestId('filter-card-West')).toBeTruthy();
    expect(mockedRunQuery).toHaveBeenCalledTimes(1);
  });

  it('exposes the card menu actions and forwards edit and remove', async () => {
    const filter = categorical();
    installFilters([filter]);
    mockedRunQuery.mockResolvedValue(queryResult(['East']));
    const onEdit = vi.fn();
    render(<FilterCard filter={filter} index={0} onEdit={onEdit} />);
    await screen.findByTestId('filter-card-East');

    fireEvent.click(screen.getByRole('button', { name: 'Filter options' }));
    expect(
      screen.getByRole('menuitem', { name: 'Add to Context' }),
    ).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Hide Card' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit Filter…' }));
    expect(onEdit).toHaveBeenCalledWith(0);

    fireEvent.click(screen.getByRole('button', { name: 'Filter options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
    expect(useStore.getState().workbook.sheets['Sheet 1'].filters).toHaveLength(
      0,
    );
  });

  it('edits range bounds with setRange and provides two slider thumbs', () => {
    const filter: Filter = {
      field: pill('Sales', false),
      kind: 'range',
      context: false,
      min: 10,
      max: 90,
      show: true,
    };
    installFilters([filter]);
    // The range card now loads the field's domain (real bounds); a failed/empty load keeps the 0-100 editor.
    mockedRunQuery.mockResolvedValue(queryResult([]));
    render(<FilterCard filter={filter} index={0} />);

    expect(screen.getAllByRole('slider')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Minimum'), {
      target: { value: '25' },
    });
    const updated = useStore.getState().workbook.sheets['Sheet 1'].filters[0];
    expect(updated.min).toBe(25);
    expect(updated.max).toBe(90);
  });

  it('changes the relative-date unit while preserving the last-N setting', () => {
    const filter: Filter = {
      field: pill('Order Date', false),
      kind: 'relative_date',
      context: false,
      relative: {
        unit: 'day',
        last: 7,
        anchor: 'today',
        includeCurrent: true,
      },
      show: true,
    };
    installFilters([filter]);
    render(<FilterCard filter={filter} index={0} />);

    expect(screen.getAllByRole('radio')).toHaveLength(5);
    expect((screen.getByLabelText('Last N') as HTMLInputElement).value).toBe(
      '7',
    );
    fireEvent.click(screen.getByLabelText('Month'));
    const relative =
      useStore.getState().workbook.sheets['Sheet 1'].filters[0].relative;
    expect(relative?.unit).toBe('month');
    expect(relative?.last).toBe(7);
  });

  it('stacks only visible active-sheet filters and summarizes Top N', () => {
    const visible: Filter = {
      field: pill('Customer'),
      kind: 'top',
      context: false,
      top: { n: 5, by: pill('Sales', false), direction: 'top' },
      show: true,
    };
    const hidden = { ...categorical(), field: pill('Hidden'), show: false };
    installFilters([visible, hidden]);

    const { container } = render(<FilterCards />);
    expect(screen.getAllByTestId('filter-card')).toHaveLength(1);
    expect(screen.getByText('Top 5 by SUM(Sales)')).toBeTruthy();
    expect(screen.queryByText('Hidden')).toBeNull();
    expect(container.querySelector('.filter-cards')).not.toBeNull();
  });
});

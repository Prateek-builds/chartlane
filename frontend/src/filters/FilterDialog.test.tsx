// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runQueryCached } from '../api';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type {
  Field,
  Filter,
  Parameter,
  Pill,
  QueryResult,
} from '../types';
import { FilterDialog } from './FilterDialog';

vi.mock('../api', () => ({ runQueryCached: vi.fn() }));

const dimensionPill: Pill = {
  field: 'Segment',
  agg: 'NONE',
  discrete: true,
  date: null,
  tableCalc: null,
  alias: null,
};

const measurePill: Pill = {
  field: 'Sales',
  agg: 'SUM',
  discrete: false,
  date: null,
  tableCalc: null,
  alias: null,
};

const datePill: Pill = {
  field: 'Order Date',
  agg: 'NONE',
  discrete: false,
  date: { part: 'year', mode: 'trunc' },
  tableCalc: null,
  alias: null,
};

const FIELDS: Field[] = [
  { name: 'Segment', type: 'string', role: 'dimension' },
  { name: 'Sales', type: 'real', role: 'measure' },
  { name: 'Order Date', type: 'date', role: 'dimension' },
];

function queryResult(values: Array<string | number | null>): QueryResult {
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

let updateFilterMock = vi.fn();

function installFilter(filter: Filter, parameters: Parameter[] = []) {
  const workbook = emptyWorkbook('Test');
  workbook.datasources = [{ id: 'ds', name: 'Data' }];
  workbook.parameters = parameters;
  workbook.sheets['Sheet 1'] = {
    ...emptySheet('ds'),
    title: 'Sheet 1',
    filters: [filter],
  };
  workbook.order = ['Sheet 1'];

  useStore.setState({
    workbook,
    activeTab: 'Sheet 1',
    fields: { ds: FIELDS },
    parameterValues: {},
    updateFilter: updateFilterMock,
  });
}

beforeEach(() => {
  updateFilterMock = vi.fn();
  vi.mocked(runQueryCached).mockReset();
  vi.mocked(runQueryCached).mockResolvedValue(
    queryResult(['Central', 'East', 'West']),
  );
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('FilterDialog', () => {
  it('loads distinct values and commits categorical selection and context', async () => {
    installFilter({
      field: dimensionPill,
      kind: 'categorical',
      context: false,
      values: ['Central', 'East', 'West'],
      exclude: false,
      show: true,
    });
    const onClose = vi.fn();
    render(<FilterDialog open filterIndex={0} onClose={onClose} />);

    await screen.findByTestId('filter-value-East');
    fireEvent.change(screen.getByLabelText('Search values'), {
      target: { value: 'eas' },
    });
    expect(screen.queryByTestId('filter-value-Central')).toBeNull();
    fireEvent.change(screen.getByLabelText('Search values'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByTestId('filter-value-East'));
    fireEvent.click(screen.getByTestId('filter-context'));
    fireEvent.click(screen.getByTestId('filter-ok'));

    const next = updateFilterMock.mock.calls[0][1] as Filter;
    // Unticking East from all three keeps the other two.
    expect(next.values).toEqual(['Central', 'West']);
    expect(next.exclude).toBe(false);
    expect(next.context).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    const request = vi.mocked(runQueryCached).mock.calls[0][0];
    expect(request.sheet.rows).toEqual([dimensionPill]);
    expect(request.sheet.filters).toEqual([]);
  });

  it('windows a long member list and shows the matches after a search from deep in the list', async () => {
    const many = Array.from({ length: 5000 }, (_, i) => `Member ${String(i).padStart(4, '0')}`);
    vi.mocked(runQueryCached).mockResolvedValue(queryResult(many));
    installFilter({ field: dimensionPill, kind: 'categorical', context: false, values: [], exclude: false, show: true });
    render(<FilterDialog open filterIndex={0} onClose={vi.fn()} />);

    const list = await screen.findByTestId('filter-values-list');
    expect(list.getAttribute('data-windowed')).toBe('true');
    expect(list.querySelectorAll('input[type=checkbox]').length).toBeLessThan(250);

    // scroll deep, then narrow the list with a search: the matches must show, not a blank window
    fireEvent.scroll(list, { target: { scrollTop: 24 * 4000 } });
    fireEvent.change(screen.getByLabelText('Search values'), { target: { value: 'Member 0012' } });
    const narrowed = screen.getByTestId('filter-values-list');
    expect(narrowed.querySelectorAll('input[type=checkbox]').length).toBe(1);
    expect(screen.getByTestId('filter-value-Member 0012')).toBeTruthy();
  });

  it('edits numeric bounds with inputs and two overlapping sliders', () => {
    installFilter({
      field: measurePill,
      kind: 'range',
      context: false,
      min: 0,
      max: 100,
      show: true,
    });
    render(<FilterDialog open filterIndex={0} onClose={vi.fn()} />);

    expect(screen.getAllByRole('slider')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Minimum'), {
      target: { value: '20' },
    });
    fireEvent.change(screen.getByLabelText('Maximum'), {
      target: { value: '80' },
    });
    fireEvent.change(screen.getByLabelText('Minimum slider'), {
      target: { value: '25' },
    });
    fireEvent.click(screen.getByTestId('filter-ok'));

    const next = updateFilterMock.mock.calls[0][1] as Filter;
    expect(next.kind).toBe('range');
    expect(next.min).toBe(25);
    expect(next.max).toBe(80);
  });

  it('commits a relative date: Last 3 months anchored on a fixed date', () => {
    installFilter({
      field: datePill,
      kind: 'relative_date',
      context: false,
      relative: { unit: 'day', last: 7, anchor: 'today', includeCurrent: true },
      show: true,
    });
    render(<FilterDialog open filterIndex={0} onClose={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'month' } });
    fireEvent.click(screen.getByTestId('rel-lastn'));
    fireEvent.change(screen.getByTestId('rel-n'), { target: { value: '3' } });
    fireEvent.change(screen.getByTestId('rel-anchor'), { target: { value: '2024-06-30' } });
    expect(screen.getByTestId('rel-preview')).toHaveTextContent('2024-04-01 – 2024-06-30');
    fireEvent.click(screen.getByTestId('filter-ok'));

    const next = updateFilterMock.mock.calls[0][1] as Filter;
    expect(next.relative).toEqual({
      unit: 'month',
      last: 3,
      anchor: '2024-06-30',
      includeCurrent: true,
    });
  });

  it('supports parameter-driven bottom N with a field and aggregate', () => {
    installFilter(
      {
        field: dimensionPill,
        kind: 'categorical',
        context: false,
        values: ['East'],
        exclude: false,
        show: true,
      },
      [{ name: 'Top count', type: 'integer', value: 7 }],
    );
    render(<FilterDialog open filterIndex={0} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole('tab', { name: 'Top' }));
    fireEvent.change(screen.getByLabelText('Direction'), {
      target: { value: 'bottom' },
    });
    fireEvent.change(screen.getByLabelText('N parameter'), {
      target: { value: 'Top count' },
    });
    fireEvent.change(screen.getByLabelText('By field'), {
      target: { value: 'Sales' },
    });
    fireEvent.change(screen.getByLabelText('Aggregate'), {
      target: { value: 'AVG' },
    });
    fireEvent.click(screen.getByTestId('filter-ok'));

    const next = updateFilterMock.mock.calls[0][1] as Filter;
    expect(next.kind).toBe('top');
    expect(next.top).toEqual(
      expect.objectContaining({
        n: 7,
        nParam: 'Top count',
        direction: 'bottom',
      }),
    );
    expect(next.top?.by).toEqual(
      expect.objectContaining({ field: 'Sales', agg: 'AVG' }),
    );
  });

  it('discards local edits on Cancel', () => {
    installFilter({
      field: measurePill,
      kind: 'range',
      context: false,
      min: 0,
      max: 100,
      show: true,
    });
    const onClose = vi.fn();
    render(<FilterDialog open filterIndex={0} onClose={onClose} />);

    fireEvent.change(screen.getByLabelText('Minimum'), {
      target: { value: '12' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(updateFilterMock).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Exclude removes the TICKED members (Tableau), it does not invert the list', async () => {
    installFilter({ field: dimensionPill, kind: 'categorical', context: false, values: ['East'], exclude: false, show: true });
    render(<FilterDialog open filterIndex={0} onClose={vi.fn()} />);
    await screen.findByTestId('filter-value-East');
    fireEvent.click(screen.getByLabelText('Exclude'));
    // East stays ticked, and is now the excluded member.
    expect((screen.getByTestId('filter-value-East') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId('filter-value-West') as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByTestId('filter-ok'));
    const next = updateFilterMock.mock.calls[0][1] as Filter;
    expect(next.values).toEqual(['East']);
    expect(next.exclude).toBe(true);
  });
});

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { Pill, QueryResult, SheetSpec } from '../types';
import { Canvas } from './Canvas';

const queryMock = vi.hoisted(() => vi.fn());
const vegaViewMock = vi.hoisted(() => vi.fn());

vi.mock('../useSheetQuery', () => ({
  useSheetQuery: queryMock,
}));

vi.mock('../viz/VegaView', () => ({
  VegaView: (props: { sheet: SheetSpec; result: QueryResult }) => {
    vegaViewMock(props);
    return <div data-testid="vega-view" />;
  },
}));

const measure: Pill = {
  field: 'Sales',
  agg: 'SUM',
  discrete: false,
};

const result: QueryResult = {
  columns: [
    {
      key: 'pages:Year',
      name: 'Year',
      field: 'Year',
      shelf: 'pages',
      type: 'integer',
      role: 'dimension',
      discrete: true,
      agg: 'NONE',
    },
    {
      key: 'rows:SUM(Sales)',
      name: 'SUM(Sales)',
      field: 'Sales',
      shelf: 'rows',
      type: 'real',
      role: 'measure',
      discrete: false,
      agg: 'SUM',
    },
  ],
  rows: [
    [2023, 10],
    [2024, 20],
    [2023, 15],
    [2024, 40],
  ],
  measureNames: [],
  totals: { grand: [], sub: [] },
  sql: 'select Year, sum(Sales) from sales group by Year',
  ms: 7,
  warnings: [],
  pages: { field: 'Year', values: [2023, 2024] },
};

function worksheet(): SheetSpec {
  const sheet = emptySheet('ds_test');
  sheet.columns = [];
  sheet.rows = [measure];
  sheet.marks.type = 'bar';
  sheet.pages = {
    field: 'Year',
    agg: 'NONE',
    discrete: true,
  };
  return sheet;
}

function installSheet(sheet: SheetSpec) {
  const workbook = emptyWorkbook('Test workbook');
  workbook.sheets['Sheet 1'] = sheet;
  workbook.order = ['Sheet 1'];
  useStore.setState({ workbook, activeTab: 'Sheet 1' });
}

beforeEach(() => {
  queryMock.mockReset();
  vegaViewMock.mockReset();
  queryMock.mockReturnValue({
    result,
    loading: false,
    error: null,
    reload: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
});

describe('Canvas pages measure axes', () => {
  it('uses the global measure range on pageIndex 0 without persisting it', () => {
    const sheet = worksheet();
    installSheet(sheet);

    render(<Canvas pageIndex={0} showStatusBar={false} />);

    expect(vegaViewMock).toHaveBeenCalled();

    const lastCall =
      vegaViewMock.mock.calls[vegaViewMock.mock.calls.length - 1];
    const viewProps = lastCall[0] as {
      sheet: SheetSpec;
      result: QueryResult;
    };

    expect(viewProps.result.rows).toEqual([
      [2023, 10],
      [2023, 15],
    ]);
    expect(viewProps.sheet.axes?.rows).toMatchObject({
      range: 'fixed',
      min: 0,
      max: 40,
    });
    expect(viewProps.sheet.axes?.rows?.max).toBe(40);

    expect(viewProps.sheet).not.toBe(sheet);
    expect(sheet.axes).toBeUndefined();
    expect(
      useStore.getState().workbook.sheets['Sheet 1'].axes,
    ).toBeUndefined();
    expect(result.rows).toHaveLength(4);
  });
});

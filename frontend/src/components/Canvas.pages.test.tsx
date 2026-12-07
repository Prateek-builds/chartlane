// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DragEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endDrag, startDrag } from '../dnd';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { Pill, QueryResult, SheetSpec } from '../types';
import { Canvas } from './Canvas';

const queryMock = vi.hoisted(() => vi.fn());
const crosstabMock = vi.hoisted(() => vi.fn());
const vegaViewMock = vi.hoisted(() => vi.fn());

vi.mock('../useSheetQuery', () => ({
  useSheetQuery: queryMock,
}));

vi.mock('../grid/Crosstab', () => ({
  Crosstab: (props: { result: QueryResult }) => {
    crosstabMock(props);
    return <div data-testid="crosstab" />;
  },
}));

vi.mock('../viz/VegaView', () => ({
  VegaView: (props: { result: QueryResult }) => {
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
      key: 'columns:SUM(Sales)',
      name: 'SUM(Sales)',
      field: 'Sales',
      shelf: 'columns',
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
    [2024, 30],
  ],
  measureNames: [],
  totals: { grand: [], sub: [] },
  sql: 'select Year, sum(Sales) from sales group by Year',
  ms: 7,
  warnings: [],
  pages: { field: 'Year', values: [2023, 2024] },
};

function transfer(): DataTransfer {
  const data: Record<string, string> = {};
  return {
    effectAllowed: 'all',
    dropEffect: 'none',
    setData: (type: string, value: string) => {
      data[type] = value;
    },
    getData: (type: string) => data[type] ?? '',
  } as unknown as DataTransfer;
}

function worksheet(): SheetSpec {
  const sheet = emptySheet('ds_test');
  sheet.title = 'Sales overview';
  sheet.columns = [measure];
  sheet.rows = [];
  sheet.marks.type = 'bar';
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
  crosstabMock.mockReset();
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
  endDrag();
});

describe('Canvas pages and trend analytics drops', () => {
  it('renders only the rows belonging to pageIndex 1', () => {
    const sheet = worksheet();
    sheet.pages = {
      field: 'Year',
      agg: 'NONE',
      discrete: true,
    };
    sheet.pagesUi = {
      history: { show: false, mode: 'marks' },
    };
    installSheet(sheet);

    render(<Canvas pageIndex={1} />);

    expect(vegaViewMock).toHaveBeenCalled();
    expect(crosstabMock).not.toHaveBeenCalled();

    const lastCall =
      vegaViewMock.mock.calls[vegaViewMock.mock.calls.length - 1];
    const viewProps = lastCall[0] as { result: QueryResult };

    expect(viewProps.result).not.toBe(result);
    expect(viewProps.result.rows).toEqual([
      [2024, 20],
      [2024, 30],
    ]);
    expect(result.rows).toHaveLength(4);
  });

  it('adds a linear trend line when a trend analytics key is dropped', () => {
    const sheet = worksheet();
    sheet.columns = [
      {
        field: 'Order Date',
        agg: 'NONE',
        discrete: false,
        date: { part: 'year', mode: 'trunc' },
      },
    ];
    sheet.rows = [measure];
    sheet.marks.type = 'line';
    installSheet(sheet);

    render(<Canvas />);

    const dataTransfer = transfer();
    startDrag({ dataTransfer } as unknown as DragEvent, {
      kind: 'analytics',
      key: 'trend-linear',
    });

    const body = screen.getByTestId('canvas-body');
    fireEvent.dragOver(body, { dataTransfer });
    fireEvent.drop(body, { dataTransfer });

    const updatedSheet = useStore.getState().workbook.sheets['Sheet 1'];
    expect(updatedSheet.trendLines).toHaveLength(1);
    expect(updatedSheet.trendLines?.[0]).toMatchObject({
      id: 't1',
      model: 'linear',
      field: measure,
    });
  });
});

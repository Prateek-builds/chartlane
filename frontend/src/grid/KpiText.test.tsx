// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { emptySheet } from '../types';
import type {
  QueryColumn,
  QueryResult,
  SheetSpec,
} from '../types';
import { isKpiSheet, KpiText } from './KpiText';

afterEach(() => {
  cleanup();
});

function makeSheet(): SheetSpec {
  const sheet = emptySheet('ds');
  sheet.marks.type = 'text';
  return sheet;
}

function measureColumn(
  key = 'sales',
  name = 'SUM(Sales)',
  field = 'Sales',
): QueryColumn {
  return {
    key,
    name,
    field,
    shelf: 'label',
    type: 'real',
    role: 'measure',
    discrete: false,
    agg: 'SUM',
  };
}

function dimensionColumn(): QueryColumn {
  return {
    key: 'region',
    name: 'Region',
    field: 'Region',
    shelf: 'detail',
    type: 'string',
    role: 'dimension',
    discrete: true,
    agg: 'NONE',
  };
}

function makeResult(
  columns: QueryColumn[] = [measureColumn()],
  rows: QueryResult['rows'] = [[1234.5]],
): QueryResult {
  return {
    columns,
    rows,
    measureNames: columns
      .filter((column) => column.role === 'measure')
      .map((column) => column.name),
    totals: { grand: [], sub: [] },
    sql: '',
    ms: 0,
    warnings: [],
  };
}

describe('KpiText', () => {
  it('detects a text mark with one value and empty shelves', () => {
    const sheet = makeSheet();

    expect(isKpiSheet(sheet, makeResult())).toBe(true);
  });

  it('rejects dimensions, multiple measures, and non-text marks', () => {
    const withDimension = makeResult(
      [dimensionColumn(), measureColumn()],
      [['East', 1234.5]],
    );
    expect(isKpiSheet(makeSheet(), withDimension)).toBe(false);

    const withTwoMeasures = makeResult(
      [
        measureColumn(),
        measureColumn('profit', 'SUM(Profit)', 'Profit'),
      ],
      [[1234.5, 50]],
    );
    expect(isKpiSheet(makeSheet(), withTwoMeasures)).toBe(false);

    const barSheet = makeSheet();
    barSheet.marks.type = 'bar';
    expect(isKpiSheet(barSheet, makeResult())).toBe(false);
  });

  it('renders only the formatted measure value', () => {
    const sheet = makeSheet();
    sheet.format.Sales = { number: 'currency', decimals: 2 };

    render(<KpiText sheet={sheet} result={makeResult()} />);

    const kpi = screen.getByTestId('xt-kpi');
    expect(kpi.textContent).toBe('$1,234.50');
    expect(kpi.childElementCount).toBe(0);
    expect(screen.queryByText('SUM(Sales)')).toBeNull();
  });

  it('applies the label font size', () => {
    const sheet = makeSheet();
    sheet.marks.labelOptions = { font: { size: 28 } };

    render(<KpiText sheet={sheet} result={makeResult()} />);

    expect(screen.getByTestId('xt-kpi').style.fontSize).toBe('28px');
  });
});

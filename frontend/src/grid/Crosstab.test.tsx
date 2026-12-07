// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../store';
import { emptySheet, pillFor } from '../types';
import type { QueryColumn, QueryResult, QueryValue } from '../types';
import { Crosstab } from './Crosstab';

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function column(
  field: string,
  name: string,
  shelf: QueryColumn['shelf'],
  role: QueryColumn['role'],
): QueryColumn {
  return {
    key: field.toLowerCase(),
    name,
    field,
    shelf,
    type: role === 'measure' ? 'real' : 'string',
    role,
    discrete: role === 'dimension',
    agg: role === 'measure' ? 'SUM' : 'NONE',
  };
}

function makeResult(columns: QueryColumn[], rows: QueryValue[][]): QueryResult {
  return {
    columns,
    rows,
    measureNames: columns.filter((c) => c.role === 'measure').map((c) => c.name),
    totals: { grand: [], sub: [] },
    sql: '',
    ms: 0,
    warnings: [],
  };
}

function makeSheet(withColumns: boolean) {
  const sheet = emptySheet('ds');
  sheet.rows = [pillFor({ name: 'Region', type: 'string', role: 'dimension' })];
  sheet.columns = withColumns
    ? [pillFor({ name: 'Category', type: 'string', role: 'dimension' })]
    : [];
  sheet.measureValues = [pillFor({ name: 'Sales', type: 'real', role: 'measure' })];
  return sheet;
}

describe('Crosstab', () => {
  it('renders nested headers and formats measure cells with the field format', () => {
    const sheet = makeSheet(true);
    sheet.format.Sales = { number: 'currency', decimals: 0 };
    const result = makeResult(
      [
        column('Region', 'Region', 'rows', 'dimension'),
        column('Category', 'Category', 'columns', 'dimension'),
        column('Sales', 'SUM(Sales)', 'measure_values', 'measure'),
      ],
      [
        ['East', 'Furniture', 1234],
        ['East', 'Technology', 20],
        ['West', 'Furniture', 30],
      ],
    );

    render(<Crosstab sheet={sheet} result={result} />);

    expect(screen.getByTestId('crosstab')).toBeTruthy();
    expect(screen.getByText('Category')).toBeTruthy();
    expect(screen.getByText('Region')).toBeTruthy();
    const columnHeaders = screen
      .getAllByTestId('xt-colheader')
      .map((element) => element.textContent);
    expect(columnHeaders).toContain('Furniture');
    expect(columnHeaders).toContain('Technology');
    expect(
      screen.getAllByTestId('xt-rowheader').map((element) => element.textContent),
    ).toContain('East');

    const formatted = screen.getByText('$1,234');
    const cell = formatted.closest('[data-testid="xt-cell"]');
    expect(cell).not.toBeNull();
    expect(cell?.className).toContain('xt-numeric');
  });

  it('renders only a small window for 5000 rows, with at least 50 rows in jsdom', () => {
    const sheet = makeSheet(false);
    const rows: QueryValue[][] = Array.from({ length: 5000 }, (_, index) => [
      `Region ${index}`,
      index,
    ]);
    const result = makeResult(
      [
        column('Region', 'Region', 'rows', 'dimension'),
        column('Sales', 'SUM(Sales)', 'measure_values', 'measure'),
      ],
      rows,
    );

    render(<Crosstab sheet={sheet} result={result} />);

    const cells = screen.getAllByTestId('xt-cell');
    expect(cells.length).toBeGreaterThanOrEqual(50);
    expect(cells.length).toBeLessThan(200);
    expect(screen.getAllByTestId('xt-rowheader').length).toBeLessThan(200);
    expect(screen.getByText('Region 0')).toBeTruthy();
    expect(screen.queryByText('Region 4999')).toBeNull();
  });

  it('separates corner column labels from one cell per row dimension', () => {
    const sheet = makeSheet(true);
    sheet.rows.push(
      pillFor({ name: 'Segment', type: 'string', role: 'dimension' }),
    );
    const result = makeResult(
      [
        column('Region', 'Region', 'rows', 'dimension'),
        column('Segment', 'Segment', 'rows', 'dimension'),
        column('Category', 'Category', 'columns', 'dimension'),
        column('Sales', 'SUM(Sales)', 'measure_values', 'measure'),
      ],
      [['East', 'Consumer', 'Furniture', 10]],
    );

    const { container } = render(<Crosstab sheet={sheet} result={result} />);
    const corner = container.querySelector('.xt-corner');
    expect(corner).not.toBeNull();
    expect(corner?.querySelector('.xt-corner-cols')?.textContent).toContain(
      'Category',
    );

    const rowCells = Array.from(
      corner?.querySelectorAll('.xt-corner-row') ?? [],
    );
    expect(rowCells.map((cell) => cell.textContent)).toEqual([
      'Region',
      'Segment',
    ]);
    const rowGrid = corner?.querySelector('.xt-corner-rows') as HTMLElement | null;
    expect(rowGrid?.style.gridTemplateColumns).toBe('160px 160px');
  });

  it('cycles measure sorting and sorts the outermost row dimension', () => {
    const setSort = vi
      .spyOn(useStore.getState(), 'setSort')
      .mockImplementation(() => {});
    const sheet = makeSheet(false);
    const result = makeResult(
      [
        column('Region', 'Region', 'rows', 'dimension'),
        column('Sales', 'SUM(Sales)', 'measure_values', 'measure'),
      ],
      [
        ['East', 10],
        ['West', 20],
      ],
    );

    render(<Crosstab sheet={sheet} result={result} />);

    const measure = screen.getByTestId('xt-sort-SUM(Sales)');
    fireEvent.click(measure);
    expect(setSort).toHaveBeenLastCalledWith({
      field: 'Sales',
      by: 'field',
      pill: null,
      direction: 'asc',
      order: [],
    });
    expect(measure.textContent).toContain('▲');

    fireEvent.click(measure);
    expect(setSort).toHaveBeenLastCalledWith({
      field: 'Sales',
      by: 'field',
      pill: null,
      direction: 'desc',
      order: [],
    });
    expect(measure.textContent).toContain('▼');

    fireEvent.click(measure);
    expect(setSort).toHaveBeenLastCalledWith({
      field: 'Sales',
      by: 'field',
      pill: null,
      direction: 'none',
      order: [],
    });
    expect(measure.textContent).not.toContain('▲');
    expect(measure.textContent).not.toContain('▼');

    fireEvent.click(screen.getByTestId('xt-sort-East'));
    expect(setSort).toHaveBeenLastCalledWith({
      field: 'Region',
      by: 'field',
      pill: null,
      direction: 'asc',
      order: [],
    });
    expect(setSort).toHaveBeenCalledTimes(4);
  });
});

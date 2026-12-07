// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useStore } from '../store';
import { emptySheet } from '../types';
import type { QueryColumn, QueryResult, QueryShelf } from '../types';
import { LegendPanel, MarksCard } from './MarksCard';

function resetSheet() {
  const state = useStore.getState();
  useStore.setState({
    activeTab: 'Sheet 1',
    workbook: {
      ...state.workbook,
      sheets: { 'Sheet 1': emptySheet('ds') },
      order: ['Sheet 1'],
    },
    past: [],
    future: [],
  });
}

function column(
  field: string,
  shelf: QueryShelf,
  overrides: Partial<QueryColumn> = {},
): QueryColumn {
  return {
    key: field,
    name: field,
    field,
    shelf,
    type: 'string',
    role: 'dimension',
    discrete: true,
    agg: 'NONE',
    ...overrides,
  };
}

function result(columns: QueryColumn[], rows: QueryResult['rows']): QueryResult {
  return {
    columns,
    rows,
    measureNames: [],
    totals: { grand: [], sub: [] },
    sql: '',
    ms: 0,
    warnings: [],
  };
}

beforeEach(resetSheet);
afterEach(cleanup);

it('changes the mark type and shows Angle only for pie marks', () => {
  render(<MarksCard />);
  const select = screen.getByTestId('mark-type') as HTMLSelectElement;

  expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
    'Automatic',
    'Bar',
    'Line',
    'Area',
    'Square',
    'Circle',
    'Text',
    'Pie',
    'Gantt Bar',
    'Shape',
  ]);
  for (const slot of ['color', 'size', 'label', 'detail', 'tooltip', 'shape']) {
    expect(screen.getByTestId(`slot-${slot}`)).toBeTruthy();
  }
  expect(screen.queryByTestId('slot-angle')).toBeNull();

  fireEvent.change(select, { target: { value: 'pie' } });
  expect(useStore.getState().workbook.sheets['Sheet 1'].marks.type).toBe('pie');
  expect(screen.getByTestId('slot-angle')).toBeTruthy();

  fireEvent.change(select, { target: { value: 'bar' } });
  expect(screen.queryByTestId('slot-angle')).toBeNull();
});

it('renders categorical colour and shape legends in ascending order', () => {
  const sheet = emptySheet('ds');
  sheet.marks.color = { field: 'Region', agg: 'NONE', discrete: true };
  sheet.marks.shape = { field: 'Segment', agg: 'NONE', discrete: true };
  const query = result(
    [column('Region', 'color'), column('Segment', 'shape')],
    [
      ['West', 'Consumer'],
      ['East', 'Corporate'],
      ['West', 'Consumer'],
      ['Central', 'Home Office'],
    ],
  );

  const { container } = render(<LegendPanel sheet={sheet} result={query} />);
  expect(screen.getByTestId('legend')).toBeTruthy();

  const colourItems = Array.from(
    container.querySelectorAll('.legend-color .legend-item'),
  );
  expect(colourItems.map((item) => item.textContent)).toEqual([
    'Central',
    'East',
    'West',
  ]);
  const swatches = Array.from(
    container.querySelectorAll('.legend-color .legend-swatch'),
  );
  expect(swatches.map((swatch) => swatch.getAttribute('data-color'))).toEqual([
    '#4e79a7',
    '#f28e2b',
    '#e15759',
  ]);

  const shapeItems = Array.from(
    container.querySelectorAll('.legend-shape .legend-item'),
  );
  expect(shapeItems.map((item) => item.querySelector('.legend-value')?.textContent)).toEqual([
    'Consumer',
    'Corporate',
    'Home Office',
  ]);
});

it('renders a continuous measure legend with a gradient and numeric extent', () => {
  const sheet = emptySheet('ds');
  sheet.marks.size = { field: 'Sales', agg: 'SUM', discrete: false };
  const query = result(
    [
      column('Sales', 'size', {
        key: 'sum_sales',
        name: 'SUM(Sales)',
        type: 'real',
        role: 'measure',
        discrete: false,
        agg: 'SUM',
      }),
    ],
    [[12.5], [-4], [12.5], [null]],
  );

  const { container } = render(<LegendPanel sheet={sheet} result={query} />);
  const section = container.querySelector('.legend-size');
  if (!section) throw new Error('Missing size legend');

  expect(section.querySelector('.legend-title')?.textContent).toBe('SUM(Sales)');
  expect(section.querySelector('.legend-gradient')).toBeTruthy();
  expect(
    Array.from(section.querySelectorAll('.legend-range span')).map(
      (node) => node.textContent,
    ),
  ).toEqual(['-4', '12.5']);
  expect(section.querySelectorAll('.legend-item')).toHaveLength(0);
});

describe('LegendPanel colours', () => {
  it('follows colorMap, and returns to the palette colour without it', async () => {
    const { render, screen } = await import('@testing-library/react');
    const { LegendPanel } = await import('./MarksCard');
    const { emptySheet } = await import('../types');
    const sheet = emptySheet('ds');
    sheet.marks.color = { field: 'Region', agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null } as never;
    const result = {
      columns: [{ key: 'c0', name: 'Region', field: 'Region', shelf: 'color', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' }],
      rows: [['East'], ['West']], measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
    } as never;
    const { container, rerender } = render(<LegendPanel sheet={{ ...sheet, marks: { ...sheet.marks, colorMap: { East: '#9c755f' } } }} result={result} />);
    const swatches = () => Array.from(container.querySelectorAll('.legend-swatch')).map((e) => e.getAttribute('data-color'));
    expect(swatches()[0]).toBe('#9c755f');
    rerender(<LegendPanel sheet={sheet} result={result} />);
    expect(swatches()[0]).not.toBe('#9c755f');
    void screen;
  });
});

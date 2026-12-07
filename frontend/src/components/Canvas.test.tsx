// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { Pill, QueryResult, SheetSpec } from '../types';
import { Canvas } from './Canvas';

const queryMock = vi.hoisted(() => vi.fn());

vi.mock('../useSheetQuery', () => ({
  useSheetQuery: queryMock,
}));

vi.mock('../grid/Crosstab', () => ({
  Crosstab: () => <div data-testid="crosstab" />,
}));

vi.mock('../viz/VegaView', () => ({
  VegaView: () => <div data-testid="vega-view" />,
}));

const dimension: Pill = {
  field: 'Category',
  agg: 'NONE',
  discrete: true,
};

const measure: Pill = {
  field: 'Sales',
  agg: 'SUM',
  discrete: false,
};

const result: QueryResult = {
  columns: [],
  rows: [
    ['East', 10],
    ['West', 20],
  ],
  measureNames: [],
  totals: { grand: [], sub: [] },
  sql: 'select 1',
  ms: 7,
  warnings: [],
};

function installSheet(configure?: (sheet: SheetSpec) => void) {
  const sheet = emptySheet('ds_test');
  sheet.title = 'Sales overview';
  configure?.(sheet);

  const workbook = emptyWorkbook('Test workbook');
  workbook.sheets['Sheet 1'] = sheet;
  workbook.order = ['Sheet 1'];
  useStore.setState({ workbook, activeTab: 'Sheet 1' });
}

beforeEach(() => {
  queryMock.mockReset();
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

describe('Canvas', () => {
  it('uses Crosstab for text marks and shows the title and query caption', () => {
    installSheet((sheet) => {
      sheet.rows = [measure];
      sheet.marks.type = 'text';
    });

    render(<Canvas />);

    expect(screen.getByTestId('canvas')).toBeTruthy();
    expect(screen.getByText('Sales overview')).toBeTruthy();
    expect(screen.getByTestId('crosstab')).toBeTruthy();
    expect(screen.queryByTestId('vega-view')).toBeNull();
    expect(screen.getByTestId('status-bar')).toBeTruthy();
    expect(screen.getByTestId('status-ms').textContent).toBe('7 ms');
    expect(screen.queryByTestId('canvas-info')).toBeNull();
  });

  it('uses VegaView for an aggregate non-text view', () => {
    installSheet((sheet) => {
      sheet.columns = [dimension];
      sheet.rows = [measure];
      sheet.marks.type = 'bar';
    });

    render(<Canvas sheetName="Sheet 1" />);

    expect(screen.getByTestId('vega-view')).toBeTruthy();
    expect(screen.queryByTestId('crosstab')).toBeNull();
  });

  it('uses Crosstab when only dimension pills are placed', () => {
    installSheet((sheet) => {
      sheet.rows = [dimension];
    });

    render(<Canvas />);

    expect(screen.getByTestId('crosstab')).toBeTruthy();
    expect(screen.queryByTestId('vega-view')).toBeNull();
  });

  it('shows the empty state when nothing is placed', () => {
    installSheet();
    queryMock.mockReturnValue({
      result: null,
      loading: false,
      error: null,
      reload: vi.fn(),
    });

    render(<Canvas />);

    expect(screen.getByTestId('canvas-empty').textContent).toBe(
      'Drop fields here to build a view',
    );
  });

  it('shows a loading shimmer and query errors', () => {
    installSheet((sheet) => {
      sheet.rows = [measure];
      sheet.marks.type = 'bar';
    });
    queryMock.mockReturnValue({
      result: null,
      loading: true,
      error: null,
      reload: vi.fn(),
    });

    const { rerender } = render(<Canvas />);
    expect(screen.getByTestId('canvas-loading')).toBeTruthy();

    queryMock.mockReturnValue({
      result: null,
      loading: false,
      error: 'Backend unavailable',
      reload: vi.fn(),
    });
    rerender(<Canvas />);

    expect(screen.queryByTestId('canvas-loading')).toBeNull();
    expect(screen.getByTestId('canvas-error').textContent).toContain(
      'Backend unavailable',
    );
  });
});

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DragEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endDrag, startDrag } from '../dnd';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { Pill, QueryResult } from '../types';
import { Canvas } from './Canvas';

const queryMock = vi.hoisted(() => vi.fn());

vi.mock('../useSheetQuery', () => ({
  useSheetQuery: queryMock,
}));

vi.mock('../grid/Crosstab', () => ({
  Crosstab: () => <div data-testid="crosstab" />,
}));

vi.mock('../viz/VegaView', () => ({
  VegaView: () => (
    <div data-testid="vega-view">
      <svg>
        <g
          className="role-axis"
          aria-label="X-axis titled SUM(Sales)"
        >
          <text>axis</text>
        </g>
      </svg>
    </div>
  ),
}));

const measure: Pill = {
  field: 'Sales',
  agg: 'SUM',
  discrete: false,
};

const result: QueryResult = {
  columns: [],
  rows: [[10], [20]],
  measureNames: [],
  totals: { grand: [], sub: [] },
  sql: 'select 1',
  ms: 7,
  warnings: [],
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

function installSheet() {
  const sheet = emptySheet('ds_test');
  sheet.title = 'Sales overview';
  sheet.columns = [measure];
  sheet.rows = [];
  sheet.marks.type = 'bar';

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
  endDrag();
  vi.restoreAllMocks();
});

describe('Canvas analytics drop target', () => {
  it('adds a reference line using the first measure on Columns', () => {
    installSheet();
    render(<Canvas />);

    const dataTransfer = transfer();
    startDrag({ dataTransfer } as unknown as DragEvent, {
      kind: 'analytics',
      key: 'average',
    });

    const body = screen.getByTestId('canvas-body');
    fireEvent.dragOver(body, { dataTransfer });
    expect(body.className).toContain('drop-over');
    expect(body.getAttribute('data-drop-over')).toBe('true');

    fireEvent.drop(body, { dataTransfer });

    const updatedSheet = useStore.getState().workbook.sheets['Sheet 1'];
    expect(updatedSheet.referenceLines).toHaveLength(1);
    expect(updatedSheet.referenceLines?.[0]).toMatchObject({
      axis: 'columns',
      formula: 'AVERAGE',
      field: measure,
    });
    expect(body.className).not.toContain('drop-over');
    expect(body.getAttribute('data-drop-over')).toBeNull();
  });
});

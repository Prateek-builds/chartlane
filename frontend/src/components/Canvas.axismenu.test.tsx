// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

function installSheet() {
  const sheet = emptySheet('ds_test');
  sheet.title = 'Sales overview';
  sheet.columns = [dimension];
  sheet.rows = [measure];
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
  vi.restoreAllMocks();
});

describe('Canvas axis context menu', () => {
  it('opens the axis dialog from an X-axis context menu', () => {
    installSheet();
    render(<Canvas />);

    fireEvent.contextMenu(screen.getByText('axis'), {
      clientX: 123,
      clientY: 87,
    });

    const menu = screen.getByTestId('axis-context-menu');
    expect(menu.getAttribute('role')).toBe('menu');
    expect(menu.style.position).toBe('fixed');
    expect(menu.style.left).toBe('123px');
    expect(menu.style.top).toBe('87px');

    const editItem = screen.getByTestId('axis-edit');
    expect(editItem.textContent).toBe('Edit Axis...');

    fireEvent.click(editItem);

    expect(screen.queryByTestId('axis-context-menu')).toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText('Edit Axis [columns]')).toBeTruthy();
  });

  it('hit-tests axis bounds when the axis is not an event target ancestor', () => {
    installSheet();
    render(<Canvas />);

    const axisRect = {
      x: 100,
      y: 80,
      left: 100,
      top: 80,
      right: 160,
      bottom: 140,
      width: 60,
      height: 60,
      toJSON: () => ({}),
    } as DOMRect;
    const emptyRect = {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0,
      toJSON: () => ({}),
    } as DOMRect;

    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: Element) {
        return this.classList.contains('role-axis') ? axisRect : emptyRect;
      },
    );

    fireEvent.contextMenu(screen.getByTestId('vega-view'), {
      clientX: 120,
      clientY: 100,
    });

    const menu = screen.getByTestId('axis-context-menu');
    expect(menu.style.left).toBe('120px');
    expect(menu.style.top).toBe('100px');

    fireEvent.click(screen.getByTestId('axis-edit'));

    expect(screen.queryByTestId('axis-context-menu')).toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText('Edit Axis [columns]')).toBeTruthy();
  });
});

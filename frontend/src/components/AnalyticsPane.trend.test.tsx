// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { Pill } from '../types';
import { AnalyticsPane } from './AnalyticsPane';

const SHEET_ID = 'analytics-pane-trend-test-sheet';

function resetStore() {
  const sales: Pill = {
    field: 'Sales',
    agg: 'SUM',
    discrete: false,
  };
  const orderDate: Pill = {
    field: 'Order Date',
    agg: 'NONE',
    discrete: false,
    date: { part: 'year', mode: 'trunc' },
  };
  const sheet = {
    ...emptySheet('test-datasource'),
    rows: [sales],
    columns: [orderDate],
  };

  useStore.setState({
    activeTab: SHEET_ID,
    workbook: {
      ...emptyWorkbook('Analytics Pane Trend Test'),
      sheets: { [SHEET_ID]: sheet },
      order: [SHEET_ID],
    },
  });
}

function currentTrendLines() {
  return (
    useStore.getState().workbook.sheets[SHEET_ID]?.trendLines ?? []
  );
}

describe('AnalyticsPane trend lines', () => {
  beforeEach(() => {
    resetStore();
  });

  afterEach(() => {
    cleanup();
  });

  it('adds a linear trend line and removes it from the sheet list', () => {
    render(<AnalyticsPane />);

    const addButton = screen.getByTestId('an-item-trend-linear');
    expect((addButton as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(addButton);

    const addedLines = currentTrendLines();
    expect(addedLines).toHaveLength(1);

    const line = addedLines[0];
    if (!line) {
      throw new Error('Expected the linear trend line to be added.');
    }

    expect(line.model).toBe('linear');
    expect(line.field?.field).toBe('Sales');
    expect(line.field?.agg).toBe('SUM');
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.click(screen.getByTestId('tl-cancel'));

    const row = screen.getByTestId(`an-trend-${line.id}`);
    expect(row.textContent).toContain('Linear trend line');

    fireEvent.click(screen.getByTestId(`an-trend-remove-${line.id}`));

    expect(currentTrendLines()).toHaveLength(0);
    expect(screen.queryByTestId(`an-trend-${line.id}`)).toBeNull();
  });
});

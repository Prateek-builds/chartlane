// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { REFERENCE_ITEMS } from '../analytics';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { Pill } from '../types';
import { AnalyticsPane } from './AnalyticsPane';

const SHEET_ID = 'analytics-pane-test-sheet';

function resetStore() {
  const sales: Pill = {
    field: 'Sales',
    agg: 'SUM',
    discrete: false,
  };
  const sheet = {
    ...emptySheet('test-datasource'),
    columns: [sales],
  };

  useStore.setState({
    activeTab: SHEET_ID,
    workbook: {
      ...emptyWorkbook('Analytics Pane Test'),
      sheets: { [SHEET_ID]: sheet },
      order: [SHEET_ID],
    },
  });
}

function currentReferenceLines() {
  return (
    useStore.getState().workbook.sheets[SHEET_ID]?.referenceLines ?? []
  );
}

describe('AnalyticsPane', () => {
  beforeEach(() => {
    resetStore();
  });

  afterEach(() => {
    cleanup();
  });

  it('shows a button for every reference item', () => {
    render(<AnalyticsPane />);

    expect(screen.getByText('Summarize')).toBeTruthy();
    expect(screen.getByText('Custom')).toBeTruthy();

    for (const item of REFERENCE_ITEMS) {
      const button = screen.getByTestId(`an-item-${item.key}`);
      expect(button.textContent).toBe(item.label);
      expect((button as HTMLButtonElement).disabled).toBe(false);
    }
  });

  it('adds an average line immediately and removes it from the list', () => {
    render(<AnalyticsPane />);

    fireEvent.click(screen.getByTestId('an-item-average'));

    const addedLines = currentReferenceLines();
    expect(addedLines).toHaveLength(1);

    const line = addedLines[0];
    if (!line) {
      throw new Error('Expected the average reference line to be added.');
    }

    expect(line.formula).toBe('AVERAGE');
    expect(line.axis).toBe('columns');
    expect(line.field?.field).toBe('Sales');
    expect(line.field?.agg).toBe('SUM');
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.click(screen.getByTestId('rl-cancel'));

    expect(screen.getByTestId(`an-row-${line.id}`)).toBeTruthy();
    fireEvent.click(screen.getByTestId(`an-remove-${line.id}`));

    expect(currentReferenceLines()).toHaveLength(0);
    expect(screen.queryByTestId(`an-row-${line.id}`)).toBeNull();
  });
});

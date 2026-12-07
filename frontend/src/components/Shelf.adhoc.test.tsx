// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { Pill as PillModel } from '../types';
import { Shelf } from './Shelf';

vi.mock('./Pill', () => ({
  Pill: ({ pill }: { pill: PillModel }) => (
    <div className={`pill ${pill.discrete ? 'discrete' : 'continuous'}`}>
      <span>{pill.field}</span>
    </div>
  ),
}));

function resetStore(): void {
  const sheet = { ...emptySheet('ds'), title: 'Sheet 1' };
  const workbook = emptyWorkbook('Test');
  workbook.sheets['Sheet 1'] = sheet;
  workbook.order = ['Sheet 1'];
  useStore.setState({
    workbook,
    activeTab: 'Sheet 1',
    past: [],
    future: [],
    saved: true,
  });
}

afterEach(() => {
  cleanup();
});

describe('Shelf ad-hoc calculations', () => {
  it('creates a calculation and adds its pill when Enter is pressed', () => {
    resetStore();
    render(<Shelf label="Rows" shelf="rows" pills={[]} />);

    const pillContainer = screen
      .getByTestId('shelf-rows')
      .querySelector('.shelf-pills');
    if (!pillContainer) throw new Error('Missing shelf pill container');

    fireEvent.dblClick(pillContainer);

    const input = screen.getByTestId('shelf-adhoc-input');
    expect((input as HTMLInputElement).placeholder).toBe(
      'Type a formula, Enter to add',
    );

    fireEvent.change(input, { target: { value: 'SUM([Sales])' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });

    const workbook = useStore.getState().workbook;
    expect(workbook.calcs).toEqual([
      {
        datasource: 'ds',
        name: 'Calculation 1',
        formula: 'SUM([Sales])',
      },
    ]);

    const rows = workbook.sheets['Sheet 1']!.rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      field: 'Calculation 1',
      agg: 'NONE',
      discrete: false,
    });
    expect(screen.queryByTestId('shelf-adhoc-input')).toBeNull();
  });
});

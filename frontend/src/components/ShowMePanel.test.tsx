// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHARTS } from '../showme';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { Field } from '../types';
import { ShowMePanel } from './ShowMePanel';

const FIELDS: Field[] = [
  { name: 'Category', type: 'string', role: 'dimension' },
  { name: 'Order Date', type: 'date', role: 'dimension' },
  { name: 'Sales', type: 'real', role: 'measure' },
  { name: 'Profit', type: 'real', role: 'measure' },
  { name: 'State', type: 'string', role: 'dimension', geo: 'state' },
];

describe('ShowMePanel', () => {
  beforeEach(() => {
    const workbook = emptyWorkbook('Test');
    workbook.datasources = [{ id: 'ds', name: 'Test data', kind: 'extract' }];
    workbook.sheets['Sheet 1'] = { ...emptySheet('ds'), title: 'Analysis' };
    workbook.order = ['Sheet 1'];

    useStore.setState({
      workbook,
      activeTab: 'Sheet 1',
      fields: { ds: FIELDS },
      selectedFields: ['Category', 'Sales'],
      saved: true,
      past: [],
      future: [],
    });
  });

  afterEach(() => cleanup());

  it('renders nothing while closed', () => {
    render(<ShowMePanel open={false} onClose={vi.fn()} />);
    expect(screen.queryByTestId('showme')).toBeNull();
  });

  it('shows every chart, field pills, availability, recommendation, and hints', () => {
    const { container } = render(<ShowMePanel open onClose={vi.fn()} />);

    for (const chart of CHARTS) {
      const tile = screen.getByTestId(`showme-${chart.kind}`);
      expect(tile.textContent).toContain(chart.label);
      expect(tile.querySelector('svg')).not.toBeNull();
    }

    const bar = screen.getByTestId('showme-bar') as HTMLButtonElement;
    const line = screen.getByTestId('showme-line') as HTMLButtonElement;
    expect(bar.disabled).toBe(false);
    expect(bar.className).toContain('is-recommended');
    expect(line.disabled).toBe(true);
    expect(screen.getByText('Category').className).toContain('is-discrete');
    expect(screen.getByText('Sales').className).toContain('is-continuous');

    const hint = container.querySelector('.showme-hint');
    expect(hint?.textContent).toContain(
      'One or more measures; dimensions are optional',
    );
    fireEvent.focus(screen.getByTestId('showme-pie'));
    expect(hint?.textContent).toContain(
      'One or more dimensions and exactly one measure',
    );
  });

  it('applies an available chart and replaces the active sheet', () => {
    const onClose = vi.fn();
    const before = useStore.getState().workbook;
    render(<ShowMePanel open onClose={onClose} />);

    fireEvent.click(screen.getByTestId('showme-bar'));

    const nextWorkbook = useStore.getState().workbook;
    const updated = nextWorkbook.sheets['Sheet 1'];
    expect(nextWorkbook).not.toBe(before);
    expect(before.sheets['Sheet 1'].marks.type).toBe('automatic');
    expect(updated.marks.type).toBe('bar');
    expect(updated.rows.map((pill) => pill.field)).toEqual(['Category']);
    expect(updated.columns.map((pill) => pill.field)).toEqual(['Sales']);
    expect(updated.columns[0].agg).toBe('SUM');
    expect(updated.title).toBe('Analysis');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not change the workbook for an unavailable chart', () => {
    const onClose = vi.fn();
    const before = useStore.getState().workbook;
    render(<ShowMePanel open onClose={onClose} />);

    fireEvent.click(screen.getByTestId('showme-line'));

    expect(useStore.getState().workbook).toBe(before);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes from its close button and Escape', () => {
    const onClose = vi.fn();
    render(<ShowMePanel open onClose={onClose} />);

    fireEvent.click(screen.getByRole('button', { name: 'Close Chart Picker' }));
    fireEvent.keyDown(screen.getByTestId('showme'), { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

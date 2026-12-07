// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Pill } from './Pill';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { Pill as PillModel } from '../types';

afterEach(() => cleanup());

const dim: PillModel = { field: 'Category', agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null };
const measure: PillModel = { field: 'Sales', agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null };

beforeEach(() => {
  const wb = emptyWorkbook('t');
  wb.sheets['Sheet 1'] = { ...emptySheet('ds'), title: 'Sheet 1', rows: [measure], columns: [dim] };
  wb.order = ['Sheet 1'];
  useStore.setState({ workbook: wb, activeTab: 'Sheet 1' });
});

function mount(pill: PillModel, onRemove = vi.fn()) {
  render(<Pill pill={pill} shelf="columns" index={0} onChange={vi.fn()} onRemove={onRemove} onEdit={vi.fn()} />);
  return onRemove;
}

describe('pill menu items', () => {
  it('dimension menu has the Tableau items', () => {
    mount(dim);
    fireEvent.contextMenu(screen.getByTestId('pill'));
    const menu = screen.getByTestId('pill-menu').textContent ?? '';
    for (const item of ['Filter…', 'Show Filter', 'Show Header', 'Include in Tooltip', 'Edit in Shelf', 'Remove']) {
      expect(menu).toContain(item);
    }
  });
  it('measure menu offers Add Table Calculation…', () => {
    mount(measure);
    fireEvent.contextMenu(screen.getByTestId('pill'));
    expect(screen.getByTestId('pill-menu').textContent).toContain('Add Table Calculation…');
  });
  it('Show Header and Include in Tooltip toggle sheet flags', () => {
    mount(dim);
    fireEvent.contextMenu(screen.getByTestId('pill'));
    fireEvent.click(screen.getByTestId('pill-menu-show-header'));
    expect(useStore.getState().workbook.sheets['Sheet 1'].hideHeaders).toEqual(['Category']);
    fireEvent.contextMenu(screen.getByTestId('pill'));
    fireEvent.click(screen.getByTestId('pill-menu-include-tooltip'));
    expect(useStore.getState().workbook.sheets['Sheet 1'].tooltipExclude).toEqual(['Category']);
  });
  it('the caret opens the menu and Delete removes a selected pill', () => {
    const onRemove = mount(dim);
    fireEvent.click(screen.getByRole('button', { name: 'Pill menu' }));
    expect(screen.getByTestId('pill-menu')).toBeTruthy();
    fireEvent.keyDown(screen.getByTestId('pill'), { key: 'Delete' });
    expect(onRemove).toHaveBeenCalled();
  });
});

describe('AGG pill label', () => {
  it('shows AGG(Name) with no aggregation list in its menu', async () => {
    const { render, screen, fireEvent } = await import('@testing-library/react');
    const { Pill } = await import('./Pill');
    render(
      <Pill
        pill={{ field: 'Profit Ratio', agg: 'AGG', discrete: false, date: null, tableCalc: null, alias: null } as never}
        shelf="rows"
        index={0}
        onChange={() => undefined}
        onRemove={() => undefined}
        onEdit={() => undefined}
      />,
    );
    expect(screen.getByText('AGG(Profit Ratio)')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Pill menu'));
    expect(screen.queryByText('Average')).toBeNull();
  });
});

describe('table calculation pills', () => {
  const tc = { ...measure, tableCalc: { type: 'running_total', computeUsing: 'table_down' } } as PillModel;
  it('shows the delta marker and Compute Using with the dimensions on the view', () => {
    mount(tc);
    expect(screen.getByTestId('pill-delta')).toBeTruthy();
    fireEvent.contextMenu(screen.getByTestId('pill'));
    expect(screen.getByTestId('pill-menu-edit-tablecalc')).toBeTruthy();
    expect(screen.getByTestId('pill-menu-clear-tablecalc')).toBeTruthy();
    fireEvent.click(screen.getByTestId('menu-compute-using'));
    const menu = screen.getByTestId('pill-menu').textContent ?? '';
    expect(menu).toContain('Table (Across then Down)');
    expect(menu).toContain('Pane (Down)');
    expect(menu).toContain('Specific Dimension: Category');
  });
  it('lists 10 quick calculations, the date ones enabled only with a date on the view', () => {
    const wb = useStore.getState().workbook;
    const sheet = wb.sheets['Sheet 1']!;
    const dated = { ...dim, field: 'Order Date', date: { part: 'year', mode: 'part' } } as PillModel;
    useStore.setState({ workbook: { ...wb, sheets: { 'Sheet 1': { ...sheet, columns: [dated] } } } });
    mount(measure);
    fireEvent.contextMenu(screen.getByTestId('pill'));
    fireEvent.click(screen.getByTestId('menu-quick-table-calculation'));
    const items = ['running-total', 'difference', 'percent-difference', 'percent-of-total', 'rank', 'moving-average', 'percentile-calc', 'yoy-growth', 'ytd-total', 'compound-growth'];
    for (const slug of items) expect(screen.getByTestId(`menu-${slug}`)).toBeTruthy();
    expect((screen.getByTestId('menu-yoy-growth') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('GR-06 Edit Group on a group pill', () => {
  it('a group field on a shelf offers Edit Group… and asks the data pane for the group dialog', () => {
    const wb = useStore.getState().workbook;
    wb.datasources = [{ id: 'ds', name: 'D', groups: [{ name: 'Category (group)', field: 'Category', members: { A: ['x'] }, includeOther: false }] } as never];
    useStore.setState({ workbook: { ...wb } });
    const seen: unknown[] = [];
    const listener = (event: Event) => seen.push((event as CustomEvent).detail);
    window.addEventListener('chartlane:open-field-dialog', listener);
    mount({ ...dim, field: 'Category (group)' });
    fireEvent.contextMenu(screen.getByTestId('pill'));
    fireEvent.click(screen.getByTestId('pill-menu-edit-group'));
    window.removeEventListener('chartlane:open-field-dialog', listener);
    expect(seen).toEqual([{ kind: 'group', field: 'Category' }]);
  });

  it('an ordinary dimension has no Edit Group…', () => {
    mount(dim);
    fireEvent.contextMenu(screen.getByTestId('pill'));
    expect(screen.queryByTestId('pill-menu-edit-group')).toBeNull();
  });
});

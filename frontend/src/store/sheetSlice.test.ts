// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { create } from 'zustand';
import { emptySheet, emptyWorkbook } from '../types';
import type { Field, Pill, SortSpec, Workbook } from '../types';
import {
  commit,
  createSheetSlice,
  type SheetStore,
} from './sheetSlice';

function makeWorkbook(): Workbook {
  const wb = emptyWorkbook('Test');
  wb.datasources = [{ id: 'ds', name: 'Data' }];
  wb.sheets['Sheet 1'] = { ...emptySheet('ds'), title: 'Sheet 1' };
  wb.order = ['Sheet 1'];
  return wb;
}

function makeStore(workbook = makeWorkbook()) {
  return create<SheetStore>((set, get) => ({
    workbook,
    activeTab: 'Sheet 1',
    fields: {},
    selectedFields: [],
    parameterValues: {},
    saved: true,
    past: [],
    future: [],
    ...createSheetSlice(set, get),
  }));
}

function pill(field: string): Pill {
  return { field, agg: 'SUM', discrete: false };
}

describe('sheetSlice', () => {
  it('commit clones the workbook, clears redo state, and bounds history', () => {
    const store = makeStore();
    const original = store.getState().workbook;
    store.setState({ future: [original] });

    commit(store.setState, store.getState, (wb) => {
      wb.name = 'Changed';
    });

    expect(store.getState().workbook).not.toBe(original);
    expect(store.getState().workbook.name).toBe('Changed');
    expect(original.name).toBe('Test');
    expect(store.getState().past).toEqual([original]);
    expect(store.getState().future).toEqual([]);
    expect(store.getState().saved).toBe(false);

    for (let i = 0; i < 105; i += 1) {
      commit(store.setState, store.getState, (wb) => {
        wb.name = `Name ${i}`;
      });
    }
    expect(store.getState().past).toHaveLength(100);
  });

  it('undo and redo restore workbook snapshots', () => {
    const store = makeStore();
    store.getState().setMarkType('bar');
    const changed = store.getState().workbook;

    store.getState().undo();
    expect(store.getState().workbook.sheets['Sheet 1']?.marks.type).toBe('automatic');
    expect(store.getState().future[0]).toBe(changed);

    store.getState().redo();
    expect(store.getState().workbook).toBe(changed);
    expect(store.getState().workbook.sheets['Sheet 1']?.marks.type).toBe('bar');
    expect(store.getState().future).toEqual([]);
  });

  it('edits, moves, replaces, and removes pills across shelves', () => {
    const store = makeStore();
    store.getState().addPill('rows', pill('Category'));
    store.getState().addPill('rows', pill('Sales'), 0);
    store.getState().updatePill('rows', 0, { agg: 'AVG' });
    store.getState().movePill('rows', 0, 'columns', 0);
    store.getState().removePill('rows', 0);
    store.getState().swapRowsColumns();
    store.getState().addPill('color', pill('Region'));
    store.getState().addPill('color', pill('Profit'));
    store.getState().movePill('color', 0, 'tooltip', 0);

    const sheet = store.getState().workbook.sheets['Sheet 1']!;
    expect(sheet.rows.map((p) => p.field)).toEqual(['Sales']);
    expect(sheet.rows[0]?.agg).toBe('AVG');
    expect(sheet.columns).toEqual([]);
    expect(sheet.marks.color).toBeNull();
    expect(sheet.marks.tooltip.map((p) => p.field)).toEqual(['Profit']);
  });

  it('creates uniquely named sheets and duplicates sheets independently', () => {
    const wb = makeWorkbook();
    wb.sheets['Sheet 3'] = { ...emptySheet('ds'), title: 'Sheet 3' };
    wb.order.push('Sheet 3');
    const store = makeStore(wb);

    store.getState().newSheet();
    expect(store.getState().activeTab).toBe('Sheet 2');
    expect(store.getState().workbook.sheets['Sheet 2']?.title).toBe('Sheet 2');
    expect(store.getState().workbook.sheets['Sheet 2']?.datasource).toBe('ds');
    expect(store.getState().workbook.order).toEqual([
      'Sheet 1',
      'Sheet 3',
      'Sheet 2',
    ]);

    store.getState().duplicateSheet('Sheet 2');
    expect(store.getState().activeTab).toBe('Sheet 2 (2)');
    expect(store.getState().workbook.order.at(-1)).toBe('Sheet 2 (2)');

    store.getState().setMarkType('bar');
    expect(store.getState().workbook.sheets['Sheet 2 (2)']?.marks.type).toBe('bar');
    expect(store.getState().workbook.sheets['Sheet 2']?.marks.type).toBe('automatic');
  });

  it('renames tabs and their references, then selects a remaining tab on delete', () => {
    const wb = makeWorkbook();
    wb.dashboards['Dashboard 1'] = {
      size: { mode: 'fixed', w: 1200, h: 800 },
      zones: [
        {
          id: 'z1',
          type: 'sheet',
          sheet: 'Sheet 1',
          x: 0,
          y: 0,
          w: 600,
          h: 400,
          floating: false,
        },
      ],
      actions: [
        {
          type: 'filter',
          source: ['Sheet 1'],
          targets: ['Sheet 1'],
          on: 'select',
          fields: [],
          clear: 'show_all',
          url: '',
        },
      ],
    };
    wb.order.push('Dashboard 1');
    const store = makeStore(wb);

    store.getState().renameTab('Sheet 1', 'Renamed');
    const renamed = store.getState().workbook;
    expect(renamed.sheets['Sheet 1']).toBeUndefined();
    expect(renamed.sheets.Renamed?.title).toBe('Renamed');
    expect(renamed.order).toEqual(['Renamed', 'Dashboard 1']);
    expect(renamed.dashboards['Dashboard 1']?.zones[0]?.sheet).toBe('Renamed');
    expect(renamed.dashboards['Dashboard 1']?.actions[0]?.source).toEqual(['Renamed']);
    expect(store.getState().activeTab).toBe('Renamed');

    store.getState().deleteTab('Renamed');
    expect(store.getState().workbook.sheets.Renamed).toBeUndefined();
    expect(store.getState().workbook.order).toEqual(['Dashboard 1']);
    expect(store.getState().activeTab).toBe('Dashboard 1');
  });

  it('updates sheet settings and non-workbook slice state', () => {
    const store = makeStore();
    const fields: Field[] = [{ name: 'Sales', type: 'real', role: 'measure' }];
    const sort: SortSpec = {
      field: 'Category',
      by: 'alpha',
      pill: null,
      direction: 'asc',
      order: [],
    };

    store.getState().setFields('ds', fields);
    store.getState().setSelectedFields(['Sales']);
    store.getState().setParameterValue('Top N', 5);
    store.getState().setSort(sort);
    store.getState().setSort({ ...sort, direction: 'desc' });
    store.getState().toggleTotals('grandRow');
    store.getState().setDualAxis(true);
    store.getState().setFormat('Sales', { number: 'currency' });
    store.getState().setFormat('Sales', { decimals: 0 });
    store.getState().setTitle('Sales analysis');

    const state = store.getState();
    const sheet = state.workbook.sheets['Sheet 1']!;
    expect(state.fields.ds).toBe(fields);
    expect(state.selectedFields).toEqual(['Sales']);
    expect(state.parameterValues['Top N']).toBe(5);
    expect(sheet.sort).toHaveLength(1);
    expect(sheet.sort[0]?.direction).toBe('desc');
    expect(sheet.totals.grandRow).toBe(true);
    expect(sheet.dualAxis).toBe(true);
    expect(sheet.format.Sales).toEqual({ number: 'currency', decimals: 0 });
    expect(sheet.title).toBe('Sales analysis');
  });
});

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { pillFor } from '../types';
import type {
  Calc,
  DashAction,
  Field,
  Filter,
  Parameter,
  Pill,
  Zone,
} from '../types';
import { createChartLaneStore } from './index';

function calcPill(name: string): Pill {
  return {
    field: name,
    agg: 'NONE',
    discrete: false,
    date: null,
    tableCalc: null,
    alias: null,
  };
}

function sheetZone(id: string): Zone {
  return {
    id,
    type: 'sheet',
    sheet: 'Sheet 1',
    field: null,
    text: null,
    direction: null,
    children: null,
    x: 0,
    y: 0,
    w: 200,
    h: 160,
    floating: false,
  };
}

describe('extra store slice', () => {
  it('initializes the workbook and renames calc pills across sheets', () => {
    const store = createChartLaneStore();
    expect(store.getState().activeTab).toBe('Sheet 1');
    expect(store.getState().workbook.name).toBe('Untitled');
    expect(store.getState().workbook.order).toEqual(['Sheet 1']);
    expect(store.getState().workbook.sheets['Sheet 1']?.datasource).toBe(
      'ds_retail',
    );

    const calc: Calc = {
      datasource: 'ds_retail',
      name: 'Profit Ratio',
      formula: 'SUM([Profit]) / SUM([Sales])',
    };
    const pill = calcPill(calc.name);
    store.getState().addCalc(calc);
    store.getState().addPill('rows', pill);
    store.getState().addPill('color', calcPill(calc.name));
    store.getState().addFilter(pill, {
      field: pill,
      kind: 'range',
      context: false,
      show: true,
    });
    store.getState().newSheet();
    store.getState().addPill('columns', calcPill(calc.name));

    const renamed = { ...calc, name: 'Profit %' };
    store.getState().updateCalc('ds_retail', calc.name, renamed);
    const workbook = store.getState().workbook;
    expect(workbook.calcs).toEqual([renamed]);
    expect(workbook.sheets['Sheet 1']?.rows[0]?.field).toBe('Profit %');
    expect(workbook.sheets['Sheet 1']?.marks.color?.field).toBe('Profit %');
    expect(workbook.sheets['Sheet 1']?.filters[0]?.field.field).toBe('Profit %');
    expect(workbook.sheets['Sheet 2']?.columns[0]?.field).toBe('Profit %');

    store.getState().addCalc({ datasource: 'ds_retail', name: 'Dep', formula: '[Profit %] * 2' });
    store.getState().updateCalc('ds_retail', 'Profit %', { ...renamed, name: 'PR' });
    expect(store.getState().workbook.calcs.find((c) => c.name === 'Dep')?.formula).toBe('[PR] * 2');
    store.getState().updateCalc('ds_retail', 'PR', renamed);
    store.getState().deleteCalc('ds_retail', 'Dep');
    store.getState().deleteCalc('ds_retail', renamed.name);
    expect(store.getState().workbook.calcs).toEqual([]);
  });

  it('adds, updates, and deletes parameters', () => {
    const store = createChartLaneStore();
    const parameter: Parameter = {
      name: 'Top N',
      type: 'integer',
      value: 10,
      allowed: { kind: 'range', min: 1, max: 50, step: 1 },
    };

    store.getState().addParameter(parameter);
    expect(store.getState().workbook.parameters).toEqual([parameter]);
    store.getState().updateParameter('Top N', {
      ...parameter,
      name: 'Top K',
      value: 5,
    });
    expect(store.getState().workbook.parameters[0]).toMatchObject({
      name: 'Top K',
      value: 5,
    });
    store.getState().deleteParameter('Top K');
    expect(store.getState().workbook.parameters).toEqual([]);
  });

  it('builds default filters and supports explicit filters and edits', () => {
    const store = createChartLaneStore();
    const category: Field = { name: 'Category', type: 'string', role: 'dimension' };
    const sales: Field = { name: 'Sales', type: 'real', role: 'measure' };
    const orderDate: Field = {
      name: 'Order Date',
      type: 'date',
      role: 'dimension',
    };
    store.getState().setFields('ds_retail', [category, sales, orderDate]);

    store.getState().addFilter(pillFor(category));
    store.getState().addFilter(pillFor(sales));
    store.getState().addFilter(pillFor(orderDate));
    const custom: Filter = {
      field: pillFor(sales),
      kind: 'condition',
      context: true,
      condition: 'SUM([Sales]) > 1000',
      show: false,
    };
    store.getState().addFilter(pillFor(sales), custom);

    const filters = store.getState().workbook.sheets['Sheet 1']?.filters ?? [];
    expect(filters.map((filter) => filter.kind)).toEqual([
      'categorical',
      'range',
      'range',
      'condition',
    ]);
    expect(filters[0]).toMatchObject({
      values: [],
      exclude: false,
      show: false,
    });
    expect(filters[1]).toMatchObject({ min: null, max: null, show: false });
    expect(filters[3]).toEqual(custom);

    store.getState().updateFilter(1, { min: 25, max: 500, show: false });
    store.getState().removeFilter(0);
    const remaining = store.getState().workbook.sheets['Sheet 1']?.filters ?? [];
    expect(remaining.map((filter) => filter.field.field)).toEqual([
      'Sales',
      'Order Date',
      'Sales',
    ]);
    expect(remaining[0]).toMatchObject({ min: 25, max: 500, show: false });
  });

  it('creates uniquely named dashboards with a root and activates them', () => {
    const store = createChartLaneStore();
    store.getState().newDashboard();
    const dashboard = store.getState().workbook.dashboards['Dashboard 1'];

    expect(store.getState().activeTab).toBe('Dashboard 1');
    expect(store.getState().workbook.order).toEqual(['Sheet 1', 'Dashboard 1']);
    expect(dashboard?.size).toEqual({ mode: 'fixed', w: 1200, h: 800 });
    expect(dashboard?.zones).toHaveLength(1);
    expect(dashboard?.zones[0]).toMatchObject({
      id: 'root',
      type: 'container',
      direction: 'vertical',
      children: [],
      w: 1200,
      h: 800,
    });

    store.getState().newDashboard();
    expect(store.getState().activeTab).toBe('Dashboard 2');
    expect(store.getState().workbook.dashboards['Dashboard 2']).toBeDefined();
  });

  it('parents, updates, and removes dashboard zones', () => {
    const store = createChartLaneStore();
    store.getState().newDashboard();
    const container: Zone = {
      ...sheetZone('c1'),
      type: 'container',
      sheet: null,
      direction: 'horizontal',
      children: [],
    };

    store.getState().addZone('Dashboard 1', container);
    store.getState().addZone('Dashboard 1', sheetZone('z1'), 'c1');
    store.getState().updateZone('Dashboard 1', 'z1', {
      w: 640,
      floating: true,
    });

    const zones = store.getState().workbook.dashboards['Dashboard 1']?.zones ?? [];
    expect(zones.map((zone) => zone.id)).toEqual(['root', 'c1', 'z1']);
    expect(zones[0]?.children).toEqual(['c1']);
    expect(zones.find((zone) => zone.id === 'c1')?.children).toEqual(['z1']);
    expect(zones.find((zone) => zone.id === 'z1')).toMatchObject({
      w: 640,
      floating: true,
    });

    store.getState().removeZone('Dashboard 1', 'z1');
    const remaining =
      store.getState().workbook.dashboards['Dashboard 1']?.zones ?? [];
    expect(remaining.some((zone) => zone.id === 'z1')).toBe(false);
    expect(remaining.find((zone) => zone.id === 'c1')?.children).toEqual([]);
  });

  it('manages dashboard actions and size', () => {
    const store = createChartLaneStore();
    store.getState().newDashboard();
    const action: DashAction = {
      type: 'filter',
      source: ['Sheet 1'],
      targets: ['Sheet 1'],
      on: 'select',
      fields: ['Region'],
      clear: 'show_all',
    };

    store.getState().addDashAction('Dashboard 1', action);
    store.getState().setDashSize('Dashboard 1', {
      mode: 'automatic',
      w: 900,
      h: 600,
    });
    expect(store.getState().workbook.dashboards['Dashboard 1']?.actions).toEqual([
      action,
    ]);
    expect(store.getState().workbook.dashboards['Dashboard 1']?.size).toEqual({
      mode: 'automatic',
      w: 900,
      h: 600,
    });

    store.getState().removeDashAction('Dashboard 1', 0);
    expect(store.getState().workbook.dashboards['Dashboard 1']?.actions).toEqual([]);
  });
});

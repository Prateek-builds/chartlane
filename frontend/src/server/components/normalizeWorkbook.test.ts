// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { emptySheet, emptyWorkbook } from '../../types';
import type { Pill } from '../../types';
import { normalizeWorkbook } from './normalizeWorkbook';

describe('normalizeWorkbook', () => {
  it('adds every editor default to a partial sheet', () => {
    const result = normalizeWorkbook({
      name: 'Imported workbook',
      sheets: {
        Sales: { datasource: 'ds' },
      },
    });

    expect(result.sheets.Sales).toEqual(emptySheet('ds'));
    expect(result.name).toBe('Imported workbook');
    expect(result.chartlane).toBe('0.1');
    expect(result.datasources).toEqual([]);
    expect(result.calcs).toEqual([]);
    expect(result.parameters).toEqual([]);
    expect(result.dashboards).toEqual({});
    expect(result.order).toEqual([]);
  });

  it('keeps existing sheet and workbook values while filling nested defaults', () => {
    const column: Pill = {
      field: 'Sales',
      agg: 'SUM',
      discrete: false,
      date: null,
      tableCalc: null,
      alias: null,
    };
    const columns = [column];
    const format = { Sales: { decimals: 2 } };
    const input = {
      chartlane: '1.0',
      name: 'Existing workbook',
      datasources: [{ id: 'ds', name: 'Data' }],
      calcs: [
        {
          datasource: 'ds',
          name: 'Profit',
          formula: '[Sales] - [Cost]',
        },
      ],
      parameters: [{ name: 'Top N', type: 'integer', value: 10 }],
      sheets: {
        Sales: {
          datasource: 'ds',
          columns,
          marks: {
            type: 'bar',
            color: column,
            label: columns,
          },
          totals: { grandRow: true },
          dualAxis: true,
          format,
          title: 'Sales overview',
        },
      },
      dashboards: {},
      order: ['Sales'],
    };

    const result = normalizeWorkbook(input);
    const sheet = result.sheets.Sales;

    expect(result.chartlane).toBe('1.0');
    expect(result.name).toBe('Existing workbook');
    expect(result.datasources).toBe(input.datasources);
    expect(result.calcs).toBe(input.calcs);
    expect(result.parameters).toBe(input.parameters);
    expect(result.order).toBe(input.order);

    expect(sheet.datasource).toBe('ds');
    expect(sheet.columns).toBe(columns);
    expect(sheet.rows).toEqual([]);
    expect(sheet.measureValues).toEqual([]);
    expect(sheet.filters).toEqual([]);
    expect(sheet.sort).toEqual([]);
    expect(sheet.marks.type).toBe('bar');
    expect(sheet.marks.color).toBe(column);
    expect(sheet.marks.label).toBe(columns);
    expect(sheet.marks.size).toBeNull();
    expect(sheet.marks.shape).toBeNull();
    expect(sheet.marks.angle).toBeNull();
    expect(sheet.marks.detail).toEqual([]);
    expect(sheet.marks.tooltip).toEqual([]);
    expect(sheet.totals).toEqual({
      grandRow: true,
      grandColumn: false,
      subtotals: false,
    });
    expect(sheet.dualAxis).toBe(true);
    expect(sheet.format).toBe(format);
    expect(sheet.title).toBe('Sales overview');
  });

  it('returns an empty workbook for non-object input', () => {
    const inputs: unknown[] = [null, undefined, 42, 'workbook', true, []];

    for (const input of inputs) {
      expect(normalizeWorkbook(input)).toStrictEqual(emptyWorkbook(''));
    }
  });

  it('drops non-object sheet and dashboard mapping values', () => {
    const result = normalizeWorkbook({
      sheets: {
        Keep: {},
        Null: null,
        Text: 'sheet',
        List: [],
        Number: 7,
      },
      dashboards: {
        Keep: { zones: [] },
        Null: null,
        Text: 'dashboard',
        List: [],
      },
    });

    expect(Object.keys(result.sheets)).toEqual(['Keep']);
    expect(Object.keys(result.dashboards)).toEqual(['Keep']);
    expect(result.sheets.Keep).toEqual(emptySheet(''));
    expect(result.dashboards.Keep).toEqual({ zones: [] });
  });
});

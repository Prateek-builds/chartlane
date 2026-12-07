// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { applyDefaultTooltip, applyHighlight } from './vegaLook';
import { emptySheet } from '../types';
import type { QueryResult } from '../types';

const result = {
  columns: [
    { key: 'c0', name: 'SUM(Sales)', field: 'Sales', shelf: 'columns', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
    { key: 'c1', name: 'Category', field: 'Category', shelf: 'rows', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
    { key: 'c2', name: 'Category', field: 'Category', shelf: 'color', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
  ],
  rows: [[10, 'Furniture', 'Furniture'], [20, 'Technology', 'Technology']],
  measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 1, warnings: [],
} as unknown as QueryResult;
const spec = { mark: 'bar', encoding: { x: { field: 'c0', type: 'quantitative' } } };

describe('default tooltip', () => {
  it('lists every dimension and measure once', () => {
    const out = applyDefaultTooltip(spec, emptySheet('ds'), result) as any;
    expect(out.encoding.tooltip.map((t: any) => t.title)).toEqual(['SUM(Sales)', 'Category']);
    expect(out.encoding.tooltip[0].format).toBe(',.2~f');
  });
  it('uses the sheet percent format', () => {
    const sheet = emptySheet('ds');
    sheet.format = { Sales: { number: 'percent', decimals: 1 } };
    const out = applyDefaultTooltip(spec, sheet, result) as any;
    expect(out.encoding.tooltip[0].format).toBe('.1%');
  });
  it('leaves tooltip pills, templates and existing tooltips alone', () => {
    const withPill = emptySheet('ds');
    withPill.marks.tooltip = [{ field: 'Sales' } as never];
    expect(applyDefaultTooltip(spec, withPill, result)).toBe(spec);
    const withText = emptySheet('ds');
    withText.marks.tooltipText = 'x';
    expect(applyDefaultTooltip(spec, withText, result)).toBe(spec);
    const mine = { mark: 'bar', encoding: { tooltip: { value: 'mine' } } };
    expect((applyDefaultTooltip(mine, emptySheet('ds'), result) as any).encoding.tooltip).toEqual({ value: 'mine' });
  });
});

describe('click selection highlight', () => {
  it('fades marks outside the selected dimension values', () => {
    const out = applyHighlight(spec, result, ['Furniture']) as any;
    expect(out.encoding.opacity.value).toBe(0.35);
    expect(out.encoding.opacity.condition.test).toContain('"Furniture"');
    expect(out.encoding.opacity.condition.test).toContain('c1');
  });
  it('does nothing without a selection or an unknown value', () => {
    expect(applyHighlight(spec, result, undefined)).toBe(spec);
    expect(applyHighlight(spec, result, ['Nope'])).toBe(spec);
  });
});

import { applyHiddenHeaders } from './vegaLook';

describe('Include in Tooltip and Show Header', () => {
  it('leaves excluded pills out of the default tooltip', () => {
    const sheet = emptySheet('ds');
    sheet.tooltipExclude = ['Category'];
    const out = applyDefaultTooltip(spec, sheet, result) as any;
    expect(out.encoding.tooltip.map((t: any) => t.title)).toEqual(['SUM(Sales)']);
  });
  it('hides axis labels and title of a pill whose header is off', () => {
    const sheet = emptySheet('ds');
    sheet.hideHeaders = ['Category'];
    const unit = { mark: 'bar', encoding: { y: { field: 'c1', type: 'nominal', title: 'Category' }, x: { field: 'c0', type: 'quantitative', title: 'SUM(Sales)' } } };
    const out = applyHiddenHeaders(unit, sheet) as any;
    expect(out.encoding.y.axis).toMatchObject({ labels: false, ticks: false, title: null });
    expect(out.encoding.x.axis).toBeUndefined();
    expect(applyHiddenHeaders(unit, emptySheet('ds'))).toBe(unit);
  });
});

import { applyWorksheetFont } from './vegaLook';
describe('worksheet font', () => {
  it('becomes the default for axes, headers, legends and text', () => {
    const sheet = emptySheet('ds');
    sheet.formatPanes = { worksheet: { font: { size: 14, color: '#d62728' } } } as never;
    const out: any = applyWorksheetFont({ mark: 'bar', config: { axis: { labelFontSize: 9 } } }, sheet);
    expect(out.config.axis.labelFontSize).toBe(14);
    expect(out.config.axis.labelColor).toBe('#d62728');
    expect(out.config.axis.titleFontSize).toBe(14);
    expect(out.config.header.labelFontSize).toBe(14);
    expect(out.config.text.fontSize).toBe(14);
  });
});

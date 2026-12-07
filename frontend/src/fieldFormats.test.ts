// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { expect, it } from 'vitest';
import { withFieldFormats } from './fieldFormats';
import { customDateFormula } from './dialogs/CustomDateDialog';
import { applyHeaderLabels } from './viz/vegaLook';
import { emptySheet } from './types';
import type { Datasource } from './types';

const ds = (fields: Datasource['fields']) => [{ id: 'ds', name: 'D', fields } as unknown as Datasource];

it("a field's default format applies unless the sheet has its own", () => {
  const sheet = emptySheet('ds');
  sheet.format = { Profit: { decimals: 1 } };
  const out = withFieldFormats(sheet, ds({ Sales: { format: { decimals: 3 } }, Profit: { format: { decimals: 5 } }, Plain: {} }));
  expect(out.format).toEqual({ Profit: { decimals: 1 }, Sales: { decimals: 3 } });
  expect(sheet.format).toEqual({ Profit: { decimals: 1 } }); // the stored sheet is untouched
  expect(withFieldFormats(sheet, ds({}))).toBe(sheet);
});

it('custom date formulas: a date part is DATEPART, a date value is DATETRUNC', () => {
  expect(customDateFormula('Order Date', 'month', 'part')).toBe("DATEPART('month', [Order Date])");
  expect(customDateFormula('Order Date', 'quarter', 'value')).toBe("DATETRUNC('quarter', [Order Date])");
});

it('Rotate Label turns a header 90 degrees and Hide row labels drops the Rows field label', () => {
  const sheet = emptySheet('ds');
  sheet.rotateLabels = ['Category'];
  sheet.formatPanes = { worksheet: { hideRowLabels: true } } as never;
  const spec = { mark: 'bar', encoding: { y: { field: 'c0', type: 'nominal', title: 'Category' }, x: { field: 'c1', type: 'quantitative', title: 'SUM(Sales)' } } };
  const out = applyHeaderLabels(spec, sheet) as any;
  expect(out.encoding.y.axis.labelAngle).toBe(-90);
  expect(out.encoding.y.title).toBeNull();
  expect(out.encoding.x.title).toBe('SUM(Sales)'); // measure axis titles stay
  expect(applyHeaderLabels(spec, emptySheet('ds'))).toBe(spec);
});

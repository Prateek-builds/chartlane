// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { emptySheet, emptyWorkbook } from '../types';
import { closeSource, copySource, duplicateSource, pasteSource, replaceSource } from './sourceActions';

function workbook() {
  const w = emptyWorkbook('t');
  w.datasources = [
    { id: 'ds_sample_sales', name: 'Sample Sales', fields: { Region: { caption: 'Area' } } },
    { id: 'other', name: 'Other', kind: 'live' as const },
  ];
  w.sheets['S'] = emptySheet('ds_sample_sales');
  w.calcs = [{ datasource: 'ds_sample_sales', name: 'Margin', formula: '[Sales] * 2' }];
  w.parameters = [{ name: 'Top N', type: 'integer', value: 3 }];
  return w;
}

describe('data source menu actions', () => {
  it('Duplicate adds "<name> (copy)" with its fields and calculations, reading from the original store source', () => {
    const result = duplicateSource(workbook(), 'ds_sample_sales')!;
    const copy = result.workbook.datasources.find((d) => d.id === result.id)!;
    expect(copy.name).toBe('Sample Sales (copy)');
    expect(copy.source).toBe('ds_sample_sales');
    expect(copy.fields).toEqual({ Region: { caption: 'Area' } });
    expect(result.workbook.calcs.filter((c) => c.datasource === result.id).map((c) => c.name)).toEqual(['Margin']);
    expect(result.workbook.datasources).toHaveLength(3);
    const again = duplicateSource(result.workbook, 'ds_sample_sales')!;
    expect(again.workbook.datasources.find((d) => d.id === again.id)!.name).toBe('Sample Sales (copy) 2');
  });

  it('a duplicate of a duplicate still points at the original, and a connector source keeps its own definition', () => {
    const first = duplicateSource(workbook(), 'ds_sample_sales')!;
    const second = duplicateSource(first.workbook, first.id)!;
    expect(second.workbook.datasources.find((d) => d.id === second.id)!.source).toBe('ds_sample_sales');
    const connector = duplicateSource(workbook(), 'other')!;
    expect(connector.workbook.datasources.find((d) => d.id === connector.id)!.source).toBeUndefined();
  });

  it('Copy then Paste carries the calculations and adds missing parameters', () => {
    const clip = copySource(workbook(), 'ds_sample_sales')!;
    const target = emptyWorkbook('b');
    target.datasources = [{ id: 'x', name: 'X' }];
    const pasted = pasteSource(target, clip);
    expect(pasted.workbook.datasources.map((d) => d.name)).toEqual(['X', 'Sample Sales (copy)']);
    expect(pasted.workbook.calcs[0]).toMatchObject({ datasource: pasted.id, name: 'Margin' });
    expect(pasted.workbook.parameters.map((p) => p.name)).toEqual(['Top N']);
  });

  it('Replace moves the sheets to the new source and brings the calculations it lacks', () => {
    const next = replaceSource(workbook(), 'ds_sample_sales', 'other');
    expect(next.sheets['S'].datasource).toBe('other');
    expect(next.calcs.some((c) => c.datasource === 'other' && c.name === 'Margin')).toBe(true);
  });

  it('Close removes the source and moves its sheets; the last source cannot be closed', () => {
    const next = closeSource(workbook(), 'ds_sample_sales')!;
    expect(next.datasources.map((d) => d.id)).toEqual(['other']);
    expect(next.sheets['S'].datasource).toBe('other');
    expect(next.calcs).toHaveLength(0);
    expect(closeSource(next, 'other')).toBeNull();
  });
});

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { emptySheet } from '../types';
import type { Filter, SheetSpec } from '../types';
import { propagatedFilters } from './applyToWorksheets';

interface FilterOptions {
  applyTo?: Filter['applyTo'];
  applyToSheets?: string[];
  show?: boolean;
  values?: Filter['values'];
}

function makeFilter(name: string, options: FilterOptions = {}): Filter {
  const filter: Filter = {
    field: {
      field: name,
      agg: 'NONE',
      discrete: true,
    },
    kind: 'categorical',
    context: false,
    values: options.values === undefined ? ['West'] : options.values,
    show: options.show ?? true,
  };

  if (options.applyTo !== undefined) {
    filter.applyTo = options.applyTo;
  }
  if (options.applyToSheets !== undefined) {
    filter.applyToSheets = options.applyToSheets;
  }

  return filter;
}

function makeSheet(datasource: string, filters: Filter[] = []): SheetSpec {
  return {
    ...emptySheet(datasource),
    filters,
  };
}

function expectedCopy(source: Filter): Filter {
  return {
    ...source,
    show: false,
    applyTo: 'this',
    applyToSheets: undefined,
  };
}

describe('propagatedFilters', () => {
  it('applies all only to other sheets using the same datasource', () => {
    const source = makeFilter('Region', { applyTo: 'all' });
    const sheets: Record<string, SheetSpec> = {
      A: makeSheet('ds1', [source]),
      B: makeSheet('ds1'),
      C: makeSheet('ds2'),
      D: makeSheet('ds1'),
    };

    const result = propagatedFilters(sheets, ['A', 'B', 'C', 'D']);

    expect(result).toStrictEqual({
      B: [expectedCopy(source)],
      D: [expectedCopy(source)],
    });
    expect(result.B[0]).not.toBe(source);
    expect(result.D[0]).not.toBe(result.B[0]);
    expect(result.A).toBeUndefined();
    expect(result.C).toBeUndefined();
  });

  it('applies selected filters only to listed sheets in sheetNames', () => {
    const source = makeFilter('Category', {
      applyTo: 'selected',
      applyToSheets: ['B', 'D', 'A'],
      show: false,
    });
    const sheets: Record<string, SheetSpec> = {
      A: makeSheet('ds1', [source]),
      B: makeSheet('ds1'),
      C: makeSheet('ds1'),
      D: makeSheet('ds1'),
    };

    const result = propagatedFilters(sheets, ['A', 'B', 'C']);

    expect(result).toStrictEqual({
      B: [expectedCopy(source)],
    });
    expect(result.A).toBeUndefined();
    expect(result.C).toBeUndefined();
    expect(result.D).toBeUndefined();
  });

  it('does not propagate filters scoped to this or without a scope', () => {
    const sheets: Record<string, SheetSpec> = {
      A: makeSheet('ds1', [
        makeFilter('Region', { applyTo: 'this' }),
        makeFilter('Category'),
      ]),
      B: makeSheet('ds1'),
    };

    expect(propagatedFilters(sheets, ['A', 'B'])).toStrictEqual({});
  });

  it('keeps the target sheet own filter when the field matches', () => {
    const source = makeFilter('Region', { applyTo: 'all' });
    const own = makeFilter('Region', {
      applyTo: 'this',
      values: ['East'],
    });
    const sheets: Record<string, SheetSpec> = {
      A: makeSheet('ds1', [source]),
      B: makeSheet('ds1', [own]),
      C: makeSheet('ds1'),
    };

    const result = propagatedFilters(sheets, ['A', 'B', 'C']);

    expect(result).toStrictEqual({
      C: [expectedCopy(source)],
    });
    expect(result.B).toBeUndefined();
    expect(sheets.B.filters).toHaveLength(1);
    expect(sheets.B.filters[0]).toBe(own);
  });

  it('does not mutate sheets, filters, or filter lists', () => {
    const source = makeFilter('Region', {
      applyTo: 'all',
      applyToSheets: ['B'],
      values: ['West', 'East'],
    });
    const own = makeFilter('Category');
    const sheets: Record<string, SheetSpec> = {
      A: makeSheet('ds1', [source]),
      B: makeSheet('ds1', [own]),
    };
    const before = JSON.stringify(sheets);
    const sourceList = sheets.A.filters;
    const targetList = sheets.B.filters;

    const result = propagatedFilters(sheets, ['A', 'B']);

    expect(JSON.stringify(sheets)).toBe(before);
    expect(sheets.A.filters).toBe(sourceList);
    expect(sheets.B.filters).toBe(targetList);
    expect(source.applyTo).toBe('all');
    expect(source.applyToSheets).toEqual(['B']);
    expect(source.show).toBe(true);
    expect(result.B[0]).not.toBe(source);
    expect(result.B).not.toBe(targetList);

    result.B[0].context = true;
    result.B.push(makeFilter('Extra'));

    expect(source.context).toBe(false);
    expect(sheets.B.filters).toEqual([own]);
    expect(JSON.stringify(sheets)).toBe(before);
  });
});

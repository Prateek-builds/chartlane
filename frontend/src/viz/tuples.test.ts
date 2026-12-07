// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { applyHighlight } from './vegaLook';
import { keepOnlyTargets, rowsOfSelection, tupleFromDatum, tupleExpression, unionTuples } from './tuples';
import type { QueryResult } from '../types';

const col = (key: string, field: string, role = 'dimension') => ({ key, name: field, field, shelf: 'columns', type: 'string', role, discrete: true, agg: 'NONE' });
const result = {
  columns: [col('c0', 'Region'), col('c1', 'Category'), col('c2', 'Sales', 'measure')],
  rows: [['East', 'Furniture', 1], ['East', 'Tech', 2], ['West', 'Furniture', 3]],
} as unknown as QueryResult;

describe('tuples', () => {
  it('takes every dimension of a mark, and only when there are two or more', () => {
    expect(tupleFromDatum({ c0: 'East', c1: 'Furniture', c2: 1 }, result)).toEqual({ Region: 'East', Category: 'Furniture' });
    expect(tupleFromDatum({ c0: 'East', c2: 1 }, result)).toBeNull();
  });

  it('leaves set (In / Out) fields and Measure Names out of the tuple', () => {
    const withSet = {
      columns: [col('c0', 'Region'), col('c1', 'Category'), col('c3', 'Region, Category Set'), col('c4', ':Measure Names')],
      rows: [],
    } as unknown as QueryResult;
    const datum = { c0: 'East', c1: 'Tech', c3: 'In', c4: 'Sales' };
    expect(tupleFromDatum(datum, withSet, new Set(['Region, Category Set', ':Measure Names']))).toEqual({ Region: 'East', Category: 'Tech' });
    expect(tupleFromDatum(datum, withSet)).toHaveProperty('Region, Category Set', 'In');
    // one real dimension left: not a tuple
    expect(tupleFromDatum({ c0: 'East', c3: 'In' }, withSet, new Set(['Region, Category Set']))).toBeNull();
  });

  it('unions without duplicates', () => {
    const a = { Region: 'East', Category: 'Tech' };
    expect(unionTuples([a], [{ Category: 'Tech', Region: 'East' }, { Region: 'West', Category: 'Tech' }])).toHaveLength(2);
  });

  it('Keep Only filters each dimension; a one-dimension selection stays a single filter', () => {
    expect(keepOnlyTargets({ field: 'Region', values: ['East'], tuples: [{ Region: 'East', Category: 'Tech' }] })).toEqual([
      { field: 'Region', values: ['East'] },
      { field: 'Category', values: ['Tech'] },
    ]);
    expect(keepOnlyTargets({ field: 'Region', values: ['East'] })).toEqual([{ field: 'Region', values: ['East'] }]);
  });

  it('View Data rows are the rows matching every dimension of a tuple', () => {
    expect(rowsOfSelection(result, { field: 'Region', values: ['East'], tuples: [{ Region: 'East', Category: 'Furniture' }] })).toEqual([
      ['East', 'Furniture', 1],
    ]);
  });

  it('highlight keeps only the marks that match all dimensions of a tuple', () => {
    const spec = { mark: 'bar', encoding: { x: { field: 'c0' } } };
    const out = applyHighlight(spec, result, ['East'], [{ Region: 'East', Category: 'Furniture' }]) as any;
    const test = out.encoding.opacity.condition.test as string;
    expect(test).toBe('(toString(datum["c0"]) === "East" && toString(datum["c1"]) === "Furniture")');
    // evaluate it
    const lit = (d: Record<string, string>) => new Function('datum', 'toString', `return ${test}`)(d, String);
    expect(lit({ c0: 'East', c1: 'Furniture' })).toBe(true);
    expect(lit({ c0: 'East', c1: 'Tech' })).toBe(false);
    expect(tupleExpression([], () => 'c0')).toBeNull();
  });
});

import { tupleFilter } from './tuples';

describe('tupleFilter', () => {
  it('builds the engine tuples filter for marks of several dimensions', () => {
    const f = tupleFilter({ tuples: [{ Region: 'East', Category: 'Furniture' }, { Region: 'West', Category: 'Tech' }] }, true)!;
    expect(f).toMatchObject({
      kind: 'tuples',
      exclude: true,
      context: false,
      tuples: [['East', 'Furniture'], ['West', 'Tech']],
    });
    expect(f.fields!.map((p) => p.field)).toEqual(['Region', 'Category']);
    expect(f.field.field).toBe('Region');
  });

  it('is not used for one dimension', () => {
    expect(tupleFilter({}, false)).toBeNull();
    expect(tupleFilter({ tuples: [{ Region: 'East' }] }, false)).toBeNull();
  });
});

import { combinedGroupFormula, combinedSetFormula, tupleCondition } from './tuples';

describe('combined-field set and group formulas', () => {
  const tuples = [{ Region: 'East', Category: "O'Brien" }, { Region: 'West', Category: 'Tech' }];
  it('matches any tuple on all its fields, quoting members', () => {
    expect(tupleCondition(tuples)).toBe("([Region] = 'East' AND [Category] = 'O''Brien') OR ([Region] = 'West' AND [Category] = 'Tech')");
  });
  it('a combined set is In / Out', () => {
    expect(combinedSetFormula(tuples.slice(1))).toBe("IF ([Region] = 'West' AND [Category] = 'Tech') THEN 'In' ELSE 'Out' END");
  });
  it('a combined group labels the selection and keeps the other combinations', () => {
    expect(combinedGroupFormula(tuples.slice(1))).toBe(
      "IF ([Region] = 'West' AND [Category] = 'Tech') THEN 'West, Tech' ELSE STR([Region]) + ', ' + STR([Category]) END",
    );
  });
});

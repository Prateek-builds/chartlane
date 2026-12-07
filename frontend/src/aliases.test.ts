// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { applyAliases } from './aliases';
import type { QueryColumn, QueryResult, QueryValue } from './types';

function makeColumn(
  field: string,
  alias?: Record<string, string>,
): QueryColumn {
  return {
    key: field,
    name: field,
    field,
    shelf: 'rows',
    type: 'string',
    role: 'dimension',
    discrete: true,
    agg: 'NONE',
    ...(alias === undefined ? {} : { alias }),
  };
}

function makeResult(
  columns: QueryColumn[],
  rows: QueryValue[][],
): QueryResult {
  return {
    columns,
    rows,
    measureNames: [],
    totals: { grand: [], sub: [] },
    sql: 'select 1',
    ms: 1,
    warnings: [],
  };
}

describe('applyAliases', () => {
  it('returns the original result when no column has a non-empty alias map', () => {
    const input = makeResult(
      [makeColumn('Category'), makeColumn('Region', {})],
      [['Furniture', 'West']],
    );

    expect(applyAliases(input)).toBe(input);
  });

  it('applies aliases and leaves unaliased values unchanged without mutating the input', () => {
    const input = makeResult(
      [makeColumn('Category', { F: 'Furniture', T: 'Technology' })],
      [['F'], ['T'], ['Other']],
    );

    const output = applyAliases(input);

    expect(output).not.toBe(input);
    expect(output.rows).not.toBe(input.rows);
    expect(output.rows[0]).not.toBe(input.rows[0]);
    expect(output.rows).toEqual([['Furniture'], ['Technology'], ['Other']]);
    expect(input.rows).toEqual([['F'], ['T'], ['Other']]);
  });

  it('stringifies numeric and boolean values and preserves null cells', () => {
    const input = makeResult(
      [
        makeColumn('Code', {
          '0': 'Zero',
          '1': 'One',
          false: 'No',
          null: 'Should not be used',
        }),
      ],
      [[1], [0], [false], [null], [2]],
    );

    expect(applyAliases(input).rows).toEqual([
      ['One'],
      ['Zero'],
      ['No'],
      [null],
      [2],
    ]);
  });

  it('applies independent aliases to multiple columns and supports empty display strings', () => {
    const input = makeResult(
      [
        makeColumn('Region', { W: 'West' }),
        makeColumn('Category', { F: '' }),
        makeColumn('Unaliased'),
      ],
      [
        ['W', 'F', 'W'],
        ['E', 'F', null],
        ['W'],
      ],
    );

    expect(applyAliases(input).rows).toEqual([
      ['West', '', 'W'],
      ['E', '', null],
      ['West'],
    ]);
  });

  it('leaves measure names, totals, and other result metadata untouched', () => {
    const input = makeResult(
      [makeColumn('Category', { A: 'Alpha' })],
      [['A']],
    );
    input.measureNames = ['A'];
    input.totals = {
      grand: [['A']],
      sub: [['A']],
      position: 'after',
    };
    input.referenceLines = [
      {
        id: 'reference',
        axis: 'rows',
        kind: 'line',
        scope: 'table',
        values: [{ value: 1 }],
      },
    ];

    const output = applyAliases(input);

    expect(output.rows).toEqual([['Alpha']]);
    expect(output.measureNames).toBe(input.measureNames);
    expect(output.measureNames).toEqual(['A']);
    expect(output.totals).toBe(input.totals);
    expect(output.totals).toEqual({
      grand: [['A']],
      sub: [['A']],
      position: 'after',
    });
    expect(output.sql).toBe(input.sql);
    expect(output.ms).toBe(input.ms);
    expect(output.warnings).toBe(input.warnings);
    expect(output.referenceLines).toBe(input.referenceLines);
  });
});

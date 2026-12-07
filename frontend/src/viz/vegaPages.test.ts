// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { emptySheet } from '../types';
import type { QueryResult } from '../types';
import { applyPageSeries } from './vegaPages';

function makeResult(
  includePage = true,
  pages?: QueryResult['pages'],
): QueryResult {
  const columns: QueryResult['columns'] = includePage
    ? [
        {
          key: '__page',
          name: 'Year',
          field: 'Year',
          shelf: 'detail',
          type: 'string',
          role: 'dimension',
          discrete: true,
          agg: 'NONE',
        },
      ]
    : [];

  return {
    columns,
    rows: [],
    measureNames: [],
    totals: { grand: [], sub: [] },
    sql: '',
    ms: 0,
    warnings: [],
    ...(pages === undefined ? {} : { pages }),
  };
}

const expectedDetail = { field: '__page', type: 'nominal' };

describe('applyPageSeries', () => {
  it('returns an unchanged deep clone when the page column is absent', () => {
    const spec = {
      data: { values: [{ value: 1 }] },
      mark: 'line',
      encoding: {
        x: { field: 'value', type: 'quantitative' },
      },
    };

    const output = applyPageSeries(
      spec,
      emptySheet('ds'),
      makeResult(false),
    );

    expect(output).toEqual(spec);
    expect(output).not.toBe(spec);
    expect(output.data).not.toBe(spec.data);
    expect(output.encoding).not.toBe(spec.encoding);
  });

  it('adds page detail while preserving existing detail channels and input', () => {
    const spec = {
      data: { values: [{ value: 1 }] },
      mark: 'line',
      encoding: {
        detail: { field: 'Segment', type: 'nominal' },
      },
    };
    const before = structuredClone(spec);

    const output = applyPageSeries(spec, emptySheet('ds'), makeResult());

    expect(spec).toEqual(before);
    expect(output.encoding.detail).toEqual([
      { field: 'Segment', type: 'nominal' },
      expectedDetail,
    ]);

    const arrayOutput = applyPageSeries(
      {
        mark: 'point',
        encoding: {
          detail: [{ field: 'Region', type: 'nominal' }],
        },
      },
      emptySheet('ds'),
      makeResult(),
    );

    expect(arrayOutput.encoding.detail).toEqual([
      { field: 'Region', type: 'nominal' },
      expectedDetail,
    ]);
  });

  it('visits facet and layer units but skips layers with their own data', () => {
    const spec = {
      facet: { row: { field: 'Category', type: 'nominal' } },
      spec: {
        data: { values: [{ value: 1 }] },
        layer: [
          {
            mark: 'line',
            encoding: {
              y: { field: 'value', type: 'quantitative' },
            },
          },
          { mark: 'point' },
          {
            data: { values: [{ threshold: 2 }] },
            mark: 'rule',
            encoding: {
              y: { datum: 2, type: 'quantitative' },
            },
          },
        ],
      },
    };

    const output = applyPageSeries(spec, emptySheet('ds'), makeResult());

    expect(output.spec.layer[0].encoding.detail).toEqual(expectedDetail);
    expect(output.spec.layer[1].encoding).toEqual({
      detail: expectedDetail,
    });
    expect(output.spec.layer[2]).toEqual(spec.spec.layer[2]);
    expect(output.spec.layer[2].encoding.detail).toBeUndefined();
    expect(output.spec.layer[2].encoding.opacity).toBeUndefined();
  });

  it('fades pages in ordered stringified domains with the current page last', () => {
    const sheet = emptySheet('ds');
    sheet.pagesUi = {
      history: { show: true, mode: 'marks', fade: true },
    };
    const result = makeResult(true, {
      field: 'Year',
      values: [2020, '2021', 2022],
    });
    const spec = {
      data: { values: [{ value: 1 }] },
      mark: 'line',
      encoding: { opacity: { value: 0.5 } },
    };

    const output = applyPageSeries(spec, sheet, result);

    expect(output.encoding.detail).toEqual(expectedDetail);
    expect(output.encoding.opacity).toEqual({
      field: '__page',
      type: 'ordinal',
      scale: {
        domain: ['2020', '2021', '2022'],
        range: [0.25, 1],
      },
      legend: null,
    });
    expect(result.pages?.values).toEqual([2020, '2021', 2022]);

    const withoutDomain = applyPageSeries(
      { mark: 'point' },
      sheet,
      makeResult(),
    );
    expect(withoutDomain.encoding.opacity.scale).toEqual({
      range: [0.25, 1],
    });
  });
});

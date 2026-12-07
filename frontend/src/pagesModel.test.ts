// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import {
  nextIndex,
  pageColumnIndex,
  pageValues,
  rowsForPage,
  speedMs,
} from './pagesModel';
import type { QueryColumn, QueryResult } from './types';

function makeResult(): QueryResult {
  const columns: QueryColumn[] = [
    {
      key: 'Year',
      name: 'Year',
      field: 'Year',
      shelf: 'pages',
      type: 'integer',
      role: 'dimension',
      discrete: true,
      agg: 'NONE',
    },
    {
      key: 'Category',
      name: 'Category',
      field: 'Category',
      shelf: 'rows',
      type: 'string',
      role: 'dimension',
      discrete: true,
      agg: 'NONE',
    },
    {
      key: 'SUM(Value)',
      name: 'SUM(Value)',
      field: 'Value',
      shelf: 'columns',
      type: 'integer',
      role: 'measure',
      discrete: false,
      agg: 'SUM',
    },
  ];

  return {
    columns,
    rows: [
      [2020, 'a', 1],
      [2021, 'b', 2],
      [2020, 'c', 3],
      [2022, 'd', 4],
      [2021, 'e', 5],
      [2022, 'f', 6],
    ],
    measureNames: ['Value'],
    totals: { grand: [], sub: [] },
    sql: 'SELECT Year, Category, SUM(Value) FROM data',
    ms: 7,
    warnings: ['kept'],
    pages: { field: 'Year', values: [2020, 2021, 2022] },
  };
}

function makeOverlayResult(): QueryResult {
  return {
    ...makeResult(),
    trendLines: [
      {
        id: 'line-2020',
        model: 'linear',
        page: 2020,
        points: [{ x: 0, y: 1 }],
      },
      {
        id: 'line-2021',
        model: 'linear',
        page: '2021',
        points: [{ x: 1, y: 2 }],
      },
      {
        id: 'line-2022',
        model: 'linear',
        page: 2022,
        points: [{ x: 2, y: 3 }],
      },
    ],
    forecast: [
      {
        model: 'additive',
        page: '2020',
        rows: [{ x: 3, value: 4 }],
      },
      {
        model: 'additive',
        page: 2021,
        rows: [{ x: 4, value: 5 }],
      },
      {
        model: 'additive',
        page: '2022',
        rows: [{ x: 5, value: 6 }],
      },
    ],
  };
}

describe('pagesModel', () => {
  it('finds the pages column and prefers explicit page values', () => {
    const result = makeResult();

    expect(pageColumnIndex(result)).toBe(0);
    expect(pageValues(result)).toEqual([2020, 2021, 2022]);

    const explicit: QueryResult = {
      ...result,
      pages: { field: 'Year', values: [2022, 2020] },
    };
    expect(pageValues(explicit)).toEqual([2022, 2020]);
  });

  it('derives distinct page values in first-seen order', () => {
    const result: QueryResult = {
      ...makeResult(),
      pages: undefined,
    };

    expect(pageValues(result)).toEqual([2020, 2021, 2022]);
  });

  it('selects only the current page when history is absent or hidden', () => {
    const result = makeResult();
    const currentRows = [
      [2021, 'b', 2],
      [2021, 'e', 5],
    ];

    const current = rowsForPage(result, 1);
    expect(current.result).toEqual({ ...result, rows: currentRows });
    expect(current.result).not.toBe(result);
    expect(current.result.columns).toBe(result.columns);
    expect(current.result.columns).toHaveLength(3);
    expect(current.trail).toEqual([false, false]);

    const hidden = rowsForPage(result, 1, {
      show: false,
      mode: 'trails',
      length: 1,
    });
    expect(hidden.result.rows).toEqual(currentRows);
    expect(hidden.result.columns).toBe(result.columns);
    expect(hidden.result.columns).toHaveLength(3);
    expect(hidden.trail).toEqual([false, false]);
    expect(result.rows).toHaveLength(6);
  });

  it('keeps marks in page order and adds page detail when history is shown', () => {
    const result = makeResult();
    const paged = rowsForPage(result, 1, {
      show: true,
      mode: 'marks',
    });

    expect(paged.result.columns).toEqual([
      ...result.columns,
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
    ]);
    expect(paged.result.columns).toHaveLength(4);
    expect(paged.result.rows).toEqual([
      [2020, 'a', 1, 2020],
      [2020, 'c', 3, 2020],
      [2021, 'b', 2, 2021],
      [2021, 'e', 5, 2021],
    ]);
    expect(paged.trail).toEqual([true, true, false, false]);

    expect(result.columns).toHaveLength(3);
    expect(result.rows[0]).toEqual([2020, 'a', 1]);
  });

  it('limits numeric trails and supports all-page trails', () => {
    const result = makeResult();
    const limited = rowsForPage(result, 2, {
      show: true,
      mode: 'trails',
      length: 2,
    });

    expect(limited.result.columns).toHaveLength(4);
    expect(limited.result.rows).toEqual([
      [2021, 'b', 2, 2021],
      [2021, 'e', 5, 2021],
      [2022, 'd', 4, 2022],
      [2022, 'f', 6, 2022],
    ]);
    expect(limited.trail).toEqual([true, true, false, false]);

    const all = rowsForPage(result, 2, {
      show: true,
      mode: 'trails',
      length: 'all',
    });
    expect(all.result.columns).toHaveLength(4);
    expect(all.result.rows).toEqual([
      [2020, 'a', 1, 2020],
      [2020, 'c', 3, 2020],
      [2021, 'b', 2, 2021],
      [2021, 'e', 5, 2021],
      [2022, 'd', 4, 2022],
      [2022, 'f', 6, 2022],
    ]);
    expect(all.trail).toEqual([true, true, true, true, false, false]);
  });

  it('returns the original result and an all-false trail without a pages column', () => {
    const result = makeResult();
    const columns = result.columns.map<QueryColumn>((column, index) =>
      index === 0 ? { ...column, shelf: 'detail' } : column,
    );
    const withoutPages: QueryResult = {
      ...result,
      columns,
      pages: undefined,
    };

    const paged = rowsForPage(withoutPages, 2, {
      show: true,
      mode: 'marks',
    });

    expect(pageColumnIndex(withoutPages)).toBe(-1);
    expect(pageValues(withoutPages)).toEqual([]);
    expect(paged.result).toBe(withoutPages);
    expect(paged.result.columns).toHaveLength(3);
    expect(paged.trail).toEqual([false, false, false, false, false, false]);
  });

  it('keeps only current-page trend lines and forecasts without history', () => {
    const result = makeOverlayResult();
    const current = rowsForPage(result, 1);

    expect(current.result.trendLines?.map((line) => line.id)).toEqual([
      'line-2021',
    ]);
    expect(current.result.trendLines?.[0]?.page).toBe('2021');
    expect(current.result.trendLines?.[0]?.trail).toBe(false);

    expect(current.result.forecast?.map((entry) => entry.page)).toEqual([2021]);
    expect(current.result.forecast?.[0]?.trail).toBe(false);
    expect(current.result.pages).toBe(result.pages);

    expect(result.trendLines?.map((line) => line.id)).toEqual([
      'line-2020',
      'line-2021',
      'line-2022',
    ]);
    expect(result.forecast).toHaveLength(3);
  });

  it('keeps shown-page overlays with trail flags and respects trail length', () => {
    const result = makeOverlayResult();
    const paged = rowsForPage(result, 2, {
      show: true,
      mode: 'trails',
      length: 2,
    });

    expect(paged.result.trendLines?.map((line) => line.id)).toEqual([
      'line-2021',
      'line-2022',
    ]);
    expect(paged.result.trendLines?.map((line) => line.trail)).toEqual([
      true,
      false,
    ]);

    expect(paged.result.forecast?.map((entry) => entry.page)).toEqual([
      2021,
      '2022',
    ]);
    expect(paged.result.forecast?.map((entry) => entry.trail)).toEqual([
      true,
      false,
    ]);
    expect(paged.result.pages).toEqual(result.pages);
  });

  it('always keeps null-page and unscoped overlays with trail false', () => {
    const result: QueryResult = {
      ...makeResult(),
      trendLines: [
        {
          id: 'global-line',
          model: 'linear',
          page: null,
          points: [],
        },
        {
          id: 'unscoped-line',
          model: 'linear',
          points: [],
        },
        {
          id: 'page-line',
          model: 'linear',
          page: 2020,
          points: [],
        },
      ],
      forecast: [
        { model: 'additive', page: null, rows: [] },
        { model: 'additive', rows: [] },
        { model: 'additive', page: 2020, rows: [] },
      ],
    };

    const current = rowsForPage(result, 1);
    expect(current.result.trendLines?.map((line) => line.id)).toEqual([
      'global-line',
      'unscoped-line',
    ]);
    expect(current.result.trendLines?.map((line) => line.trail)).toEqual([
      false,
      false,
    ]);
    expect(current.result.forecast?.map((entry) => entry.page)).toEqual([
      null,
      undefined,
    ]);
    expect(current.result.forecast?.map((entry) => entry.trail)).toEqual([
      false,
      false,
    ]);

    const history = rowsForPage(result, 2, {
      show: true,
      mode: 'marks',
    });
    expect(history.result.trendLines?.map((line) => line.id)).toEqual([
      'global-line',
      'unscoped-line',
      'page-line',
    ]);
    expect(history.result.trendLines?.map((line) => line.trail)).toEqual([
      false,
      false,
      true,
    ]);
    expect(history.result.forecast?.map((entry) => entry.trail)).toEqual([
      false,
      false,
      true,
    ]);
  });

  it('advances, clamps, and wraps page indices', () => {
    expect(nextIndex(3, 1, 1, false)).toBe(2);
    expect(nextIndex(3, 2, 1, false)).toBe(2);
    expect(nextIndex(3, 0, -1, false)).toBe(0);
    expect(nextIndex(3, 2, 1, true)).toBe(0);
    expect(nextIndex(3, 0, -1, true)).toBe(2);
    expect(nextIndex(0, 0, 1, true)).toBe(0);
  });

  it('maps playback speeds to milliseconds and defaults to normal', () => {
    expect(speedMs('slow')).toBe(1500);
    expect(speedMs('normal')).toBe(800);
    expect(speedMs('fast')).toBe(350);
    expect(speedMs()).toBe(800);
  });
});

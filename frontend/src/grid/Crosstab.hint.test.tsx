// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptySheet, pillFor } from '../types';
import type {
  FormatSpec,
  QueryColumn,
  QueryResult,
  QueryValue,
} from '../types';
import { Crosstab } from './Crosstab';

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function makeSheet() {
  const sheet = emptySheet('ds');
  sheet.rows = [pillFor({ name: 'Region', type: 'string', role: 'dimension' })];
  sheet.measureValues = [
    pillFor({ name: 'Sales', type: 'real', role: 'measure' }),
  ];
  return sheet;
}

function makeResult(format: FormatSpec): QueryResult {
  const columns: QueryColumn[] = [
    {
      key: 'region',
      name: 'Region',
      field: 'Region',
      shelf: 'rows',
      type: 'string',
      role: 'dimension',
      discrete: true,
      agg: 'NONE',
    },
    {
      key: 'sales',
      name: 'SUM(Sales)',
      field: 'Sales',
      shelf: 'measure_values',
      type: 'real',
      role: 'measure',
      discrete: false,
      agg: 'SUM',
      format,
    },
  ];
  const rows: QueryValue[][] = [['East', 0.1234]];

  return {
    columns,
    rows,
    measureNames: ['SUM(Sales)'],
    totals: { grand: [], sub: [] },
    sql: '',
    ms: 0,
    warnings: [],
  };
}

describe('Crosstab measure format hints', () => {
  it('uses the result column format when the sheet has no user format', () => {
    const sheet = makeSheet();
    const result = makeResult({ number: 'percent', decimals: 1 });

    render(<Crosstab sheet={sheet} result={result} />);

    expect(screen.getByText('12.3%')).toBeTruthy();
  });

  it('prefers the user sheet format over the result column hint', () => {
    const sheet = makeSheet();
    sheet.format.Sales = { number: 'number', decimals: 2 };
    const result = makeResult({ number: 'percent', decimals: 1 });

    render(<Crosstab sheet={sheet} result={result} />);

    expect(screen.getByText('0.12')).toBeTruthy();
    expect(screen.queryByText('12.3%')).toBeNull();
  });
});

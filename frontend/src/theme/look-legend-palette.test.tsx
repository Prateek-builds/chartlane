// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { LegendPanel } from '../components/MarksCard';
import { emptySheet } from '../types';
import type { QueryResult } from '../types';

afterEach(cleanup);

it('sorts discrete colour legend values ascending and uses the Tableau 10 palette', () => {
  const sheet = emptySheet('ds');
  sheet.marks.color = { field: 'Category', agg: 'NONE', discrete: true };
  const query: QueryResult = {
    columns: [
      {
        key: 'Category',
        name: 'Category',
        field: 'Category',
        shelf: 'color',
        type: 'string',
        role: 'dimension',
        discrete: true,
        agg: 'NONE',
      },
    ],
    rows: [['Technology'], ['Furniture'], ['Office Supplies']],
    measureNames: [],
    totals: { grand: [], sub: [] },
    sql: '',
    ms: 0,
    warnings: [],
  };

  const { container } = render(<LegendPanel sheet={sheet} result={query} />);
  const items = Array.from(
    container.querySelectorAll('.legend-color .legend-item'),
  );
  expect(items.map((item) => item.textContent)).toEqual([
    'Furniture',
    'Office Supplies',
    'Technology',
  ]);

  const swatches = Array.from(
    container.querySelectorAll<HTMLElement>('.legend-color .legend-swatch'),
  );
  expect(swatches).toHaveLength(3);
  expect(swatches[0].getAttribute('data-color')).toBe('#4e79a7');
  expect(swatches[0].style.backgroundColor).toBe('rgb(78, 121, 167)');
  expect(swatches[1].getAttribute('data-color')).toBe('#f28e2b');
  expect(swatches[1].style.backgroundColor).toBe('rgb(242, 142, 43)');
});

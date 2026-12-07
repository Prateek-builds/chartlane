// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { expect, it } from 'vitest';
import { buildVegaSpec } from './vegaSpec';
import { applyShowMe } from '../showme';
import { emptySheet } from '../types';
import type { Field, QueryResult } from '../types';

const segment: Field = { name: 'Segment', type: 'string', role: 'dimension', geo: null };
const sales: Field = { name: 'Sales', type: 'real', role: 'measure', geo: null };

it('a box-plot sheet draws a boxplot mark per segment over the records', () => {
  const sheet = applyShowMe(emptySheet('ds'), 'box', [segment, sales]);
  const result = {
    columns: [
      { key: 'c0', name: 'Segment', field: 'Segment', shelf: 'columns', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
      { key: 'c1', name: 'SUM(Sales)', field: 'Sales', shelf: 'rows', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
      { key: 'c2', name: 'Order ID', field: 'Order ID', shelf: 'detail', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
    ],
    rows: [['A', 10, 'o1'], ['A', 20, 'o2'], ['B', 5, 'o3']],
    measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
  } as unknown as QueryResult;
  const spec = buildVegaSpec(sheet, result, { width: 400, height: 300 }) as any;
  const json = JSON.stringify(spec);
  expect(json).toContain('"type":"boxplot"');
  expect(json).toContain('"extent":1.5');
});

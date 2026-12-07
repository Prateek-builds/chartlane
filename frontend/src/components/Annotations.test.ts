// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import type { QueryResult } from '../types';
import { markAnnotation, resolveTokens } from './Annotations';

const result = {
  columns: [
    { key: 'c0', name: 'Category', field: 'Category', shelf: 'rows', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
    { key: 'c1', name: 'Sub-Category', field: 'Sub-Category', shelf: 'rows', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
    { key: 'c2', name: 'SUM(Sales)', field: 'Sales', shelf: 'columns', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
  ],
  rows: [['Technology', 'Copiers', 13946312], ['Furniture', 'Chairs', 100]],
  measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
} as unknown as QueryResult;

describe('mark annotations', () => {
  it('prefills one line per dimension and measure', () => {
    const a = markAnnotation(result, ['Technology'])!;
    expect(a.text.split('\n')).toEqual(['Category: Technology', 'Sub-Category: Copiers', 'SUM(Sales): 13,946,312']);
  });
  it('resolves <Field> tokens from the mark values', () => {
    const a = markAnnotation(result, ['Furniture'])!;
    expect(resolveTokens('Best: <Sub-Category> (<SUM(Sales)>) <Nope>', a.data)).toBe('Best: Chairs (100) <Nope>');
  });
});

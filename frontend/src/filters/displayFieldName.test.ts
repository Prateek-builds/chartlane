// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { MEASURE_NAMES } from '../types';
import type { Filter } from '../types';
import { describeFilter, displayFieldName } from './filterLogic';

describe('displayFieldName', () => {
  it('strips one leading colon from pseudo fields and leaves other names unchanged', () => {
    expect(displayFieldName(MEASURE_NAMES)).toBe('Measure Names');
    expect(displayFieldName(':Measure Values')).toBe('Measure Values');
    expect(displayFieldName('Region')).toBe('Region');
    expect(displayFieldName('::Measure Names')).toBe(':Measure Names');
  });

  it('uses the display field name in filter descriptions', () => {
    const filter: Filter = {
      field: {
        field: MEASURE_NAMES,
        agg: 'NONE',
        discrete: true,
        date: null,
        tableCalc: null,
        alias: null,
      },
      kind: 'categorical',
      context: false,
      values: ['Sales'],
      exclude: false,
      show: true,
    };

    expect(describeFilter(filter)).toBe('Measure Names: 1 selected');
  });
});

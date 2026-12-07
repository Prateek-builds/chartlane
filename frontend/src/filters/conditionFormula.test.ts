// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { buildCondition, parseCondition } from './conditionFormula';

describe('conditionFormula', () => {
  it('builds a simple SUM condition', () => {
    expect(
      buildCondition({
        agg: 'SUM',
        field: 'Sales',
        op: '>',
        value: 1000,
      }),
    ).toBe('SUM([Sales]) > 1000');
  });

  it('preserves AVG and COUNTD aggregation names', () => {
    expect(
      buildCondition({
        agg: 'AVG',
        field: 'Profit',
        op: '<=',
        value: 12.5,
      }),
    ).toBe('AVG([Profit]) <= 12.5');

    expect(
      buildCondition({
        agg: 'COUNTD',
        field: 'Customer',
        op: '=',
        value: 4,
      }),
    ).toBe('COUNTD([Customer]) = 4');
  });

  it('builds a between condition with lower and upper bounds', () => {
    expect(
      buildCondition({
        agg: 'SUM',
        field: 'Sales',
        op: 'between',
        value: 10,
        valueTo: 20,
      }),
    ).toBe('SUM([Sales]) >= 10 AND SUM([Sales]) <= 20');
  });

  it('parses a simple comparison condition', () => {
    expect(parseCondition('SUM([Sales]) > 1000')).toEqual({
      agg: 'SUM',
      field: 'Sales',
      op: '>',
      value: 1000,
    });
  });

  it('parses a between condition', () => {
    expect(
      parseCondition('SUM([Sales]) >= 10 AND SUM([Sales]) <= 20'),
    ).toEqual({
      agg: 'SUM',
      field: 'Sales',
      op: 'between',
      value: 10,
      valueTo: 20,
    });
  });

  it('returns null for unsupported or inconsistent formulas', () => {
    expect(parseCondition('SUM([Sales]) BETWEEN 10 AND 20')).toBeNull();
    expect(
      parseCondition('SUM([Sales]) >= 10 AND AVG([Sales]) <= 20'),
    ).toBeNull();
    expect(parseCondition('ATTR([Sales]) > 10')).toBeNull();
    expect(parseCondition('not a condition')).toBeNull();
  });
});

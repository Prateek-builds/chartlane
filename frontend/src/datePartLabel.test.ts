// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { datePartLabel, datePartLabelExpr } from './datePartLabel';

describe('datePartLabel', () => {
  it('prints quarters as Q1..Q4', () => {
    expect([1, 2, 3, 4].map((v) => datePartLabel('quarter', v))).toEqual(['Q1', 'Q2', 'Q3', 'Q4']);
  });
  it('prints month names and weekday names (1 = Sunday)', () => {
    expect(datePartLabel('month', 1)).toBe('January');
    expect(datePartLabel('month', 12)).toBe('December');
    expect(datePartLabel('weekday', 1)).toBe('Sunday');
    expect(datePartLabel('weekday', 7)).toBe('Saturday');
  });
  it('prints weeks and hours', () => {
    expect(datePartLabel('week', 11)).toBe('Week 11');
    expect(datePartLabel('hour', 0)).toBe('12 AM');
    expect(datePartLabel('hour', 13)).toBe('1 PM');
  });
  it('leaves other parts, nulls and bad values alone', () => {
    expect(datePartLabel('year', 2024)).toBe('2024');
    expect(datePartLabel('day', 5)).toBe('5');
    expect(datePartLabel('month', 13)).toBe('13');
    expect(datePartLabel('month', 'x')).toBe('x');
    expect(datePartLabel('quarter', null)).toBe('Null');
    expect(datePartLabel(undefined, 3)).toBe('3');
  });
  it('has Vega expressions for the labelled parts only', () => {
    expect(datePartLabelExpr('quarter')).toContain("'Q'");
    expect(datePartLabelExpr('month')).toContain('January');
    expect(datePartLabelExpr('year')).toBeNull();
  });
});

import { exactDateLabel } from './datePartLabel';
describe('exactDateLabel', () => {
  it('prints exact dates like Tableau', () => {
    expect(exactDateLabel('month', '2022-01-01')).toBe('January 2022');
    expect(exactDateLabel('quarter', '2022-04-01')).toBe('Q2 2022');
    expect(exactDateLabel('day', '2022-03-05')).toBe('March 5, 2022');
    expect(exactDateLabel('year', '2022-01-01')).toBe('2022');
  });
});

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { relativeRange } from './relativeRange';

describe('relativeRange', () => {
  it('Last 3 months anchored 2024-06-30 covers 2024-04-01..2024-06-30', () => {
    expect(relativeRange({ unit: 'month', last: 3, anchor: '2024-06-30', includeCurrent: true })).toEqual({ from: '2024-04-01', to: '2024-06-30' });
  });
  it('Last (previous) month, This month, Next month, To date', () => {
    const a = '2024-06-15';
    expect(relativeRange({ unit: 'month', last: 1, anchor: a, includeCurrent: false })).toEqual({ from: '2024-05-01', to: '2024-05-31' });
    expect(relativeRange({ unit: 'month', last: 1, anchor: a, includeCurrent: true })).toEqual({ from: '2024-06-01', to: '2024-06-30' });
    expect(relativeRange({ unit: 'month', next: 1, anchor: a, includeCurrent: false } as never)).toEqual({ from: '2024-07-01', to: '2024-07-31' });
    expect(relativeRange({ unit: 'year', last: 1, anchor: a, includeCurrent: true, toDate: true })).toEqual({ from: '2024-01-01', to: '2024-06-15' });
  });
});

import { shownDate } from './DateFilterPanel';
describe('shownDate', () => {
  it('lists dates the Tableau way', () => {
    expect(shownDate('2023-01-05')).toBe('1/5/2023');
    expect(shownDate('2023-12-25 00:00:00')).toBe('12/25/2023');
    expect(shownDate('x')).toBe('x');
  });
});

import { datePartLabel } from '../datePartLabel';
describe('date part list labels', () => {
  it('lists month names and quarters', () => {
    expect(datePartLabel('month', '1')).toBe('January');
    expect(datePartLabel('quarter', '3')).toBe('Q3');
    expect(datePartLabel('day', '15')).toBe('15');
  });
});

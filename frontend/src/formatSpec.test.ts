// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { formatWithSpec, isDateLike } from './formatSpec';

describe('formatWithSpec', () => {
  it('delegates numeric and null Tableau formats before other rules', () => {
    expect(formatWithSpec(1234.5, { tableau: '#,##0.00' })).toBe(
      '1,234.50',
    );
    expect(
      formatWithSpec(null, { tableau: '0', null: 'Missing' }),
    ).toBe('Null');
  });

  it('uses the default and custom null labels', () => {
    expect(formatWithSpec(null, {})).toBe('Null');
    expect(formatWithSpec(undefined, { null: 'Missing' })).toBe(
      'Missing',
    );
    expect(formatWithSpec(null, { null: '' })).toBe('');
  });

  it('formats Date objects and requested ISO dates with the default pattern', () => {
    expect(formatWithSpec(new Date(2024, 0, 2), {})).toBe(
      '2024-01-02',
    );
    expect(formatWithSpec('2024-01-02', { number: 'date' })).toBe(
      '2024-01-02',
    );
    expect(
      formatWithSpec('2024-01-02T03:04:05', { date: 'yyyy-mm-dd' }),
    ).toBe('2024-01-02');
  });

  it('supports all date tokens and twelve-hour AM/PM formatting', () => {
    expect(
      formatWithSpec('2024-03-05T14:06:07', {
        number: 'date',
        date: 'yyyy yy mmmm mmm mm m dddd ddd dd d hh nn ss AM/PM',
      }),
    ).toBe('2024 24 March Mar 03 3 Tuesday Tue 05 5 02 06 07 PM');
  });

  it('returns invalid dates without throwing', () => {
    expect(
      formatWithSpec('2023-02-29', {
        number: 'date',
        date: 'yyyy/mm/dd',
      }),
    ).toBe('2023-02-29');
    expect(formatWithSpec(new Date('invalid'), { date: 'yyyy' })).toBe(
      'Invalid Date',
    );
  });

  it('formats percentages with automatic or explicit decimals', () => {
    expect(formatWithSpec(0.1234, { number: 'percent' })).toBe('12%');
    expect(
      formatWithSpec(0.1234, { number: 'percent', decimals: 2 }),
    ).toBe('12.34%');
  });

  it('formats currency with a default or custom prefix', () => {
    expect(formatWithSpec(1234.56, { number: 'currency' })).toBe(
      '$1,235',
    );
    expect(
      formatWithSpec(1234.56, {
        number: 'currency',
        decimals: 2,
        prefix: '€',
        suffix: ' EUR',
      }),
    ).toBe('€1,234.56 EUR');
  });

  it('uses exponential notation for scientific numbers', () => {
    expect(
      formatWithSpec(12345, { number: 'scientific', decimals: 2 }),
    ).toBe('1.23e+4');
  });

  it('scales and labels K, M, and B units', () => {
    expect(formatWithSpec(1234, { units: 'K', decimals: 2 })).toBe(
      '1.23K',
    );
    expect(
      formatWithSpec(1234567, { units: 'M', decimals: 2 }),
    ).toBe('1.23M');
    expect(
      formatWithSpec(1234567890, { units: 'B', decimals: 2 }),
    ).toBe('1.23B');
    expect(formatWithSpec(1000, { units: 'K' })).toBe('1K');
  });

  it('applies default decimals, explicit decimals, and thousands separators', () => {
    expect(formatWithSpec(1234, undefined)).toBe('1,234');
    expect(formatWithSpec(1234.56, null)).toBe('1,234.56');
    expect(formatWithSpec(1234.5, { decimals: 3 })).toBe('1,234.500');
  });

  it('supports minus and parenthesized negatives with outer affixes', () => {
    expect(formatWithSpec(-1234, {})).toBe('-1,234');
    expect(formatWithSpec(-1234, { negative: 'parens' })).toBe(
      '(1,234)',
    );
    expect(
      formatWithSpec(-1234, {
        negative: 'parens',
        prefix: '$',
        suffix: ' USD',
      }),
    ).toBe('$(1,234) USD');
  });

  it('passes strings through and identifies date-like values', () => {
    expect(formatWithSpec('plain text', { prefix: '$' })).toBe(
      'plain text',
    );
    expect(formatWithSpec('2024-01-02', {})).toBe('2024-01-02');
    expect(isDateLike(new Date(2024, 0, 2))).toBe(true);
    expect(isDateLike('2024-01-02')).toBe(true);
    expect(isDateLike('2024-01-02T03:04:05')).toBe(true);
    expect(isDateLike('01/02/2024')).toBe(false);
    expect(isDateLike(42)).toBe(false);
  });
});

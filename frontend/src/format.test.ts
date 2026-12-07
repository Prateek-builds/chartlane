// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { colorScale, compactNumber, formatValue } from './format';

describe('format utilities', () => {
  it('formats automatic numbers and preserves null and string semantics', () => {
    expect(formatValue(1234567)).toBe('1,234,567');
    expect(formatValue(1234.567)).toBe('1,234.57');
    expect(formatValue(1234.5)).toBe('1,234.5');
    expect(formatValue(null)).toBe('Null');
    expect(formatValue(undefined)).toBe('Null');
    expect(formatValue('001, raw')).toBe('001, raw');
  });

  it('supports explicit numeric styles, decimals, and affixes', () => {
    expect(formatValue(1234, { number: 'currency' })).toBe('$1,234');
    expect(formatValue(0.1256, { number: 'percent' })).toBe('12.56%');
    expect(
      formatValue(12.36, {
        number: 'number',
        decimals: 1,
        prefix: '~',
        suffix: ' units',
      }),
    ).toBe('~12.4 units');
    expect(formatValue(1234, { number: 'scientific', decimals: 2 })).toBe(
      '1.23e+3',
    );
  });

  it('formats dates in ISO form without discarding non-midnight times', () => {
    expect(formatValue(new Date('2024-01-02T00:00:00Z'))).toBe('2024-01-02');
    expect(formatValue(new Date('2024-01-02T03:04:05Z'))).toBe(
      '2024-01-02T03:04:05.000Z',
    );
  });

  it('compacts positive and negative axis labels', () => {
    expect(compactNumber(1200)).toBe('1.2K');
    expect(compactNumber(3400000)).toBe('3.4M');
    expect(compactNumber(2000000)).toBe('2M');
    expect(compactNumber(-1200)).toBe('-1.2K');
    expect(compactNumber(999)).toBe('999');
  });

  it('interpolates and clamps sequential colours', () => {
    const scale = colorScale([0, 10], 'sequential');
    expect(scale(0)).toBe('#eef3fb');
    expect(scale(5)).toBe('#86a1c2');
    expect(scale(10)).toBe('#1d4e89');
    expect(scale(20)).toBe('#1d4e89');
  });

  it('centres diverging colours on zero', () => {
    const scale = colorScale([-10, 10], 'diverging');
    expect(scale(-10)).toBe('#c0392b');
    expect(scale(0)).toBe('#f5f5f5');
    expect(scale(10)).toBe('#1d6fa5');
    expect(scale(-20)).toBe('#c0392b');
  });
});

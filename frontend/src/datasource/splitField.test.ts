// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { detectSeparator, maxParts, splitCalcs } from './splitField';

describe('splitField', () => {
  it('detects space, comma and dash from the values', () => {
    expect(detectSeparator(['Claire Gute', 'Darrin Van Huff'])).toBe(' ');
    expect(detectSeparator(['a,b', 'c,d,e'])).toBe(',');
    expect(detectSeparator(['2024-01-02', '2024-03-04'])).toBe('-');
  });
  it('finds nothing when the separator is rare or absent', () => {
    expect(detectSeparator(['East', 'West', 'South', 'North'])).toBeNull();
    expect(detectSeparator([null, ''])).toBeNull();
    expect(detectSeparator(['a b', 'c', 'd', 'e', 'f'])).toBeNull();
  });
  it('counts parts', () => {
    expect(maxParts(['a b', 'c d e'], ' ')).toBe(3);
    expect(maxParts(['a'], ' ')).toBe(1);
  });
  it('builds first/last/all split calculations', () => {
    expect(splitCalcs('F', '-', 'first', 2, 5).map((c) => c.formula)).toEqual(['SPLIT([F], "-", 1)', 'SPLIT([F], "-", 2)']);
    expect(splitCalcs('F', '-', 'last', 2, 5).map((c) => c.formula)).toEqual(['SPLIT([F], "-", -2)', 'SPLIT([F], "-", -1)']);
    expect(splitCalcs('F', '-', 'all', 0, 3)).toHaveLength(3);
  });
});

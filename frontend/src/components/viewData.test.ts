// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { expect, it } from 'vitest';
import { formatCell } from './viewData';

it('rounds numbers and prints Null for missing values', () => {
  expect(formatCell(4494008.810000002)).toBe('4,494,008.81');
  expect(formatCell(12)).toBe('12');
  expect(formatCell(null)).toBe('Null');
  expect(formatCell('East')).toBe('East');
});

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* Reference test.
 * New module frontend/src/tableauFormat.ts exporting formatTableauNumber(value: number | null | undefined, fmt: string): string
 * Tableau stores a field's number format as an Excel-style pattern: sections `positive;negative;zero`, `#`/`0` digits,
 * `,` thousands separator (a comma AFTER the last digit placeholder scales by 1000 each), `.` decimals, `%` multiplies
 * by 100, quoted text and a leading `$` are literal, `E+00` scientific. The importer also hands over Tableau's own
 * prefix form `c"$"#,##0` (a leading `c` = currency pattern follows; M13 FORMAT.md). Rounding is half away from zero.
 * null/undefined -> 'Null' (as the rest of ChartLane). */
import { describe, expect, it } from 'vitest'
import { formatTableauNumber as f } from './tableauFormat'

describe('formatTableauNumber', () => {
  it.each([
    [1234.5, '#,##0', '1,235'],
    [0.5, '#,##0', '1'],
    [-0.5, '#,##0', '-1'],
    [1234.5, '#,##0.00', '1,234.50'],
    [1234567.891, '#,##0.0', '1,234,567.9'],
    [42, '0000', '0042'],
    [0.256, '0.0%', '25.6%'],
    [0.256, '0%', '26%'],
    [5, '"$"#,##0.00', '$5.00'],
    [1234, '$#,##0', '$1,234'],
    [1234, 'c"$"#,##0', '$1,234'],
    [-1234, '#,##0;(#,##0)', '(1,234)'],
    [-1234.5, '"$"#,##0.00;("$"#,##0.00)', '($1,234.50)'],
    [0, '#,##0;-#,##0;"-"', '-'],
    [1500000, '0.0,,"M"', '1.5M'],
    [12500, '0.0,"K"', '12.5K'],
    [2500000000, '0.0,,,"B"', '2.5B'],
    [12345, '0.00E+00', '1.23E+04'],
    [0.000123, '0.00E+00', '1.23E-04'],
    [7, '0.0', '7.0'],
    [1234.5, '#,##0 "units"', '1,235 units'],
  ])('%s with %s -> %s', (v, fmt, out) => {
    expect(f(v as number, fmt)).toBe(out)
  })
  it('null and undefined', () => {
    expect(f(null, '#,##0')).toBe('Null')
    expect(f(undefined, '#,##0')).toBe('Null')
  })
  it('an empty pattern falls back to the plain number', () => {
    expect(f(1234.5, '')).toBe('1,234.5')
  })
})

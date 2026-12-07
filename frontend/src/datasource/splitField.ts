// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/** Split helpers for the data source grid: separator detection (Tableau's automatic Split) and the SPLIT calculations. */

export interface SeparatorChoice {
  value: string;
  label: string;
}

export const SEPARATORS: SeparatorChoice[] = [
  { value: ' ', label: 'space' },
  { value: ',', label: 'comma' },
  { value: '-', label: 'dash' },
  { value: '/', label: 'slash' },
  { value: '|', label: 'pipe' },
  { value: ';', label: 'semicolon' },
  { value: ':', label: 'colon' },
  { value: '_', label: 'underscore' },
  { value: '.', label: 'period' },
];

export function separatorLabel(value: string): string {
  return SEPARATORS.find((choice) => choice.value === value)?.label ?? `"${value}"`;
}

/** The separator found in most of the (non-empty) values; at least a third of them must contain it. */
export function detectSeparator(values: unknown[]): string | null {
  const texts = values.filter((v) => v !== null && v !== undefined && String(v) !== '').map(String);
  if (texts.length === 0) return null;
  let best: { value: string; hits: number } | null = null;
  for (const choice of SEPARATORS) {
    const hits = texts.filter((text) => text.includes(choice.value)).length;
    if (hits > 0 && (!best || hits > best.hits)) best = { value: choice.value, hits };
  }
  return best && best.hits * 3 >= texts.length ? best.value : null;
}

/** The most parts any value splits into (at least 1), capped. */
export function maxParts(values: unknown[], separator: string, cap = 10): number {
  let most = 1;
  for (const v of values) {
    if (v === null || v === undefined) continue;
    most = Math.max(most, String(v).split(separator).length);
  }
  return Math.min(most, cap);
}

export type SplitOff = 'first' | 'last' | 'all';

export interface SplitCalc {
  name: string;
  formula: string;
}

/** The calculations for a split: "<field> - Split 1..N". 'last' counts from the end, 'all' uses every part found. */
export function splitCalcs(column: string, separator: string, off: SplitOff, count: number, parts: number): SplitCalc[] {
  const quoted = JSON.stringify(separator);
  const n = off === 'all' ? parts : Math.max(1, count);
  return Array.from({ length: n }, (_, index) => {
    const token = off === 'last' ? -(n - index) : index + 1;
    return { name: `${column} - Split ${index + 1}`, formula: `SPLIT([${column}], ${quoted}, ${token})` };
  });
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { ComputedReferenceLine, QueryResult, ReferenceLine, SheetSpec } from '../types';

const RECALC_FORMULAS = ['AVERAGE', 'MEDIAN', 'MIN', 'MAX', 'SUM'];

function aggregate(formula: string, values: number[]): number | null {
  if (!values.length) return null;
  switch (formula) {
    case 'AVERAGE':
      return values.reduce((a, b) => a + b, 0) / values.length;
    case 'SUM':
      return values.reduce((a, b) => a + b, 0);
    case 'MIN':
      return Math.min(...values);
    case 'MAX':
      return Math.max(...values);
    default: {
      const sorted = [...values].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
    }
  }
}

/**
 * "Show recalculated line for highlighted or selected data points": when marks
 * are selected, a second line is computed over only the selection and drawn
 * beside the full one. Done on the client from the marks' values.
 */
export function recalculatedReferenceLines(
  sheet: SheetSpec,
  result: QueryResult,
  selected: string[] | undefined,
): { lines: ComputedReferenceLine[]; definitions: ReferenceLine[] } {
  const lines: ComputedReferenceLine[] = [];
  const definitions: ReferenceLine[] = [];
  if (!selected?.length) return { lines, definitions };
  const wanted = new Set(selected);

  for (const def of sheet.referenceLines ?? []) {
    if (!def.recalculated || def.kind !== 'line' || !RECALC_FORMULAS.includes(def.formula) || !def.field) continue;
    const measure = result.columns.findIndex((c) => c.role === 'measure' && c.field === def.field!.field);
    if (measure < 0) continue;
    const values: number[] = [];
    for (const row of result.rows) {
      const hit = row.some((cell, index) => index !== measure && cell != null && wanted.has(String(cell)));
      const v = Number(row[measure]);
      if (hit && Number.isFinite(v)) values.push(v);
    }
    const value = aggregate(def.formula, values);
    if (value === null) continue;
    const id = `${def.id}#selection`;
    definitions.push({
      ...def,
      id,
      recalculated: false,
      color: '#d62728',
      lineStyle: 'solid',
      label: 'custom',
      labelText: `Selection ${def.formula.toLowerCase()}: ${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value)}`,
    });
    lines.push({ id, axis: def.axis, kind: 'line', scope: def.scope, values: [{ value }] });
  }
  return { lines, definitions };
}

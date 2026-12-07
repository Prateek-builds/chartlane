// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { pillLabel } from '../types';
import type { Pill, QueryColumn, SheetSpec } from '../types';

/** A short date label for a legend tick: "2022", "Jan 2022", "Jan 5, 2022". */
export function formatLegendDate(time: number, part: string | undefined): string {
  const date = new Date(time);
  if (part === 'year') return String(date.getUTCFullYear());
  if (part === 'quarter' || part === 'month') return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/** The first and last time among date values (ISO strings or epoch ms). */
export function dateRange(values: unknown[]): [number, number] | null {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    const time = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : NaN;
    if (!Number.isFinite(time)) continue;
    min = Math.min(min, time);
    max = Math.max(max, time);
  }
  return min <= max ? [min, max] : null;
}

/** Every pill of the view, whatever shelf or marks card it sits on. */
function allPills(sheet: SheetSpec): Pill[] {
  const marks = sheet.marks;
  return [
    ...sheet.rows,
    ...sheet.columns,
    ...(marks.color ? [marks.color] : []),
    ...(marks.size ? [marks.size] : []),
    ...(marks.shape ? [marks.shape] : []),
    ...(marks.detail ?? []),
    ...(marks.label ?? []),
    ...(marks.tooltip ?? []),
  ];
}

/**
 * The d3 time format for an exact (continuous) date column, as Tableau shows it
 * in a tooltip: "2022", "January 2022", "January 5, 2022"; never epoch ms.
 * Returns null for columns that are not exact dates.
 */
export function dateTooltipFormat(column: QueryColumn, sheet: SheetSpec): string | null {
  if (column.type !== 'date' && column.type !== 'datetime') return null;
  const pill = allPills(sheet).find(
    (item) => item.date?.mode === 'trunc' && !item.discrete && pillLabel(item) === column.name,
  );
  if (!pill?.date) return null;
  const part = pill.date.part;
  if (part === 'year') return '%Y';
  if (part === 'quarter' || part === 'month') return '%B %Y';
  return '%B %-d, %Y';
}

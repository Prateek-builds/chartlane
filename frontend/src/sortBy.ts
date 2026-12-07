// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { Pill, SheetSpec, SortSpec } from './types';

const isMeasure = (pill: Pill): boolean => pill.agg !== 'NONE';

/** Tableau toolbar sort: the innermost dimension on the shelves. */
export function sortTarget(sheet: SheetSpec): Pill | undefined {
  return [...sheet.rows, ...sheet.columns].filter((p) => !isMeasure(p)).at(-1);
}

/** The measure the dimension is ranked by: the first one in the view. */
export function sortMeasure(sheet: SheetSpec): Pill | null {
  return (
    [...sheet.rows, ...sheet.columns].find(isMeasure) ??
    sheet.measureValues?.[0] ??
    null
  );
}

export function activeSort(sheet: SheetSpec): SortSpec | undefined {
  const target = sortTarget(sheet);
  return target ? sheet.sort.find((s) => s.field === target.field) : undefined;
}

/** Sort by the measure; pressing the active direction again clears it. */
export function toggleSort(sheet: SheetSpec, direction: 'asc' | 'desc'): SheetSpec {
  const target = sortTarget(sheet);
  if (!target) return sheet;
  const current = activeSort(sheet);
  const rest = sheet.sort.filter((s) => s.field !== target.field);
  if (current && current.direction === direction && current.by === 'field') {
    return { ...sheet, sort: rest };
  }
  const measure = sortMeasure(sheet);
  const entry: SortSpec = {
    field: target.field,
    by: measure ? 'field' : 'alpha',
    pill: measure,
    direction,
    order: [],
  };
  return { ...sheet, sort: [...rest, entry] };
}

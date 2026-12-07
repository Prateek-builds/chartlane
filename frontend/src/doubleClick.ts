// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { MEASURE_NAMES, MEASURE_VALUES, pillFor } from './types';
import type { Field, Pill, SheetSpec } from './types';

type Shelf = 'rows' | 'columns';

function isMeasurePill(pill: Pill): boolean {
  return pill.agg !== 'NONE' || pill.field === MEASURE_VALUES;
}

function isDatePill(pill: Pill): boolean {
  return pill.date != null;
}

function targetShelf(sheet: SheetSpec, field: Field, pill: Pill): Shelf {
  const { rows, columns } = sheet;
  if (isMeasurePill(pill)) {
    // A further measure joins the shelf that already holds one (Rows first), so
    // two measures stack as panes; only a drag makes a scatter. The first
    // measure goes to Rows on an empty sheet, otherwise to Columns once Rows
    // holds a dimension.
    if (rows.some(isMeasurePill)) return 'rows';
    if (columns.some(isMeasurePill)) return 'columns';
    return rows.length === 0 ? 'rows' : 'columns';
  }

  const lastDimensionShelf = (): Shelf | null => {
    const lastRow = [...rows].reverse().find((p) => !isMeasurePill(p));
    const lastColumn = [...columns].reverse().find((p) => !isMeasurePill(p));
    if (lastRow && !lastColumn) return 'rows';
    if (lastColumn && !lastRow) return 'columns';
    if (lastRow && lastColumn) return 'columns';
    return null;
  };
  // A further dimension joins the shelf of the dimension already there.
  const sameShelf = lastDimensionShelf();
  if (sameShelf) return sameShelf;

  if (rows.some(isMeasurePill)) return 'columns';
  if (columns.some(isMeasurePill)) return 'rows';
  // Empty sheet: dimensions start on Rows, dates on Columns.
  return isDatePill(pill) || field.type === 'date' || field.type === 'datetime'
    ? 'columns'
    : 'rows';
}

/**
 * Tableau's double-click placement of one or several data pane fields, as one
 * sheet change (so a single undo reverts all of it).
 */
export function placeFields(sheet: SheetSpec, fields: Field[]): SheetSpec {
  let next = sheet;
  for (const field of fields) {
    if (field.name === MEASURE_NAMES || field.name === MEASURE_VALUES) continue;
    const pill = pillFor(field);
    const shelf = targetShelf(next, field, pill);
    next = { ...next, [shelf]: [...next[shelf], pill] };
  }
  return next;
}

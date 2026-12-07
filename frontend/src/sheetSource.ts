// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { isMissingField } from './pillMissing';
import type { Field, Pill, SheetSpec, Workbook } from './types';

/** Which data source a sheet queries when the Data pane's current source differs from it. */

function shelfPills(sheet: SheetSpec): Pill[] {
  const { color, size, shape, angle, path, label, detail, tooltip } = sheet.marks;
  return [
    ...sheet.rows,
    ...sheet.columns,
    ...sheet.measureValues,
    ...[color, size, shape, angle, path, sheet.pages].filter((pill): pill is Pill => Boolean(pill)),
    ...label,
    ...detail,
    ...tooltip,
  ];
}

export function isBlankSheet(sheet: SheetSpec): boolean {
  return !sheet.datasource || (!shelfPills(sheet).length && !sheet.filters.length && !sheet.blend);
}

/** A source just added becomes the Data pane's current source. Only a blank sheet moves to it: pills stay on their own source. */
export function withNewSource(sheet: SheetSpec, id: string): SheetSpec {
  return isBlankSheet(sheet) ? { ...sheet, datasource: id } : sheet;
}

function usedFields(sheet: SheetSpec): Pill[] {
  return [...shelfPills(sheet), ...sheet.filters.map((filter) => filter.field)];
}

/** The picked source is loaded and has every field the sheet names. */
function hasAll(sheet: SheetSpec, id: string, workbook: Workbook, fields: Record<string, Field[]>): boolean {
  return Boolean(fields[id]?.length) && !usedFields(sheet).some((pill) => isMissingField(pill, workbook, id, fields));
}

/** The user picked a source: a broken sheet (a pill names a field its source lacks) moves to it if it has every field. */
export function sheetFollowsPick(
  sheet: SheetSpec,
  id: string,
  workbook: Workbook,
  fields: Record<string, Field[]>,
): boolean {
  if (!id || id === sheet.datasource || isBlankSheet(sheet) || sheet.blend) return false;
  return (
    usedFields(sheet).some((pill) => isMissingField(pill, workbook, sheet.datasource, fields)) &&
    hasAll(sheet, id, workbook, fields)
  );
}

/** The first fields placed on a blank sheet come from the pane's current source: the sheet is on that source. */
export function blankSheetTakesSource(
  before: SheetSpec,
  after: SheetSpec,
  id: string,
  workbook: Workbook,
  fields: Record<string, Field[]>,
): boolean {
  if (!id || id === after.datasource || !isBlankSheet(before) || isBlankSheet(after) || after.blend) return false;
  return hasAll(after, id, workbook, fields);
}

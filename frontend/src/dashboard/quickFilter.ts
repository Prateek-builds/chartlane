// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { Field, Filter, Pill, SheetSpec } from '../types';

/** Dimension names of a sheet's data source (falls back to the pills the sheet uses). */
export function sheetDimensions(sheet: SheetSpec | undefined, fields: Field[] | undefined): string[] {
  if (!sheet) return [];
  const names: string[] = [];
  const push = (name: string | undefined) => {
    if (name && !names.includes(name)) names.push(name);
  };
  for (const field of fields ?? []) {
    if (field.role === 'dimension') push(field.name);
  }
  if (!names.length) {
    const pills: (Pill | null | undefined)[] = [
      ...sheet.rows,
      ...sheet.columns,
      sheet.marks.color,
      ...sheet.marks.detail,
    ];
    for (const pill of pills) {
      if (pill && pill.agg === 'NONE') push(pill.field);
    }
  }
  return names;
}

function isDate(field: Field | undefined, pill: Pill): boolean {
  return Boolean(pill.date) || field?.type === 'date' || field?.type === 'datetime';
}

/** A new filter card for a dashboard quick filter: all values pass (exclude nothing), card shown. */
export function newQuickFilter(fieldName: string, field: Field | undefined): Filter {
  const pill: Pill = { field: fieldName, agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null };
  if (isDate(field, pill)) {
    return { field: { ...pill, discrete: false }, kind: 'range', context: false, min: null, max: null, show: true };
  }
  return { field: pill, kind: 'categorical', context: false, values: [], exclude: true, show: true };
}

/** Sheet filters with a card-ready filter for the field (existing ones are shown, never duplicated). */
export function withQuickFilter(sheet: SheetSpec, fieldName: string, field: Field | undefined): Filter[] {
  const existing = sheet.filters.findIndex((filter) => filter.field.field === fieldName);
  if (existing >= 0) {
    return sheet.filters.map((filter, index) => (index === existing ? { ...filter, show: true } : filter));
  }
  return [...sheet.filters, newQuickFilter(fieldName, field)];
}

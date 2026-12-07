// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { ComputeUsing, Pill, SheetSpec } from './types';

/** Analysis > Percentage of: Table / Pane / Cell turn every plain measure in the view into a percent of total. */
export type PercentOf = 'none' | 'table' | 'pane' | 'cell';

const COMPUTE: Record<Exclude<PercentOf, 'none'>, ComputeUsing> = {
  table: 'table_across_then_down',
  pane: 'pane_down',
  cell: 'cell',
};

const isPlainMeasure = (pill: Pill): boolean =>
  pill.agg !== 'NONE' && pill.agg !== 'AGG' && !pill.date && (!pill.tableCalc || pill.tableCalc.type === 'percent_of_total');

const mapPills = (pills: Pill[], mode: PercentOf): Pill[] =>
  pills.map((pill) => {
    if (!isPlainMeasure(pill)) return pill;
    if (mode === 'none') return pill.tableCalc ? { ...pill, tableCalc: null } : pill;
    return { ...pill, tableCalc: { type: 'percent_of_total', computeUsing: COMPUTE[mode] } };
  });

export function currentPercentOf(sheet: SheetSpec): PercentOf {
  const pills = [...sheet.rows, ...sheet.columns, ...sheet.marks.label].filter(isPlainMeasure);
  const first = pills.find((pill) => pill.tableCalc?.type === 'percent_of_total');
  if (!first?.tableCalc) return 'none';
  return (Object.entries(COMPUTE).find(([, value]) => value === first.tableCalc!.computeUsing)?.[0] as PercentOf | undefined) ?? 'table';
}

export function setPercentOf(sheet: SheetSpec, mode: PercentOf): SheetSpec {
  return {
    ...sheet,
    rows: mapPills(sheet.rows, mode),
    columns: mapPills(sheet.columns, mode),
    marks: { ...sheet.marks, label: mapPills(sheet.marks.label, mode) },
  };
}

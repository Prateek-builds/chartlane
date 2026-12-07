// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { Calc, SheetSpec } from './types';

const SUFFIX = ' (Count)';

/** Tableau's generated record count: "<Table> (Count)", named after the data source here. */
export function recordCountName(sourceName: string): string {
  return `${sourceName}${SUFFIX}`;
}

export function isRecordCountField(name: string): boolean {
  return name.endsWith(SUFFIX);
}

/** The pill label Tableau shows for it: CNT(Orders). */
export function recordCountLabel(name: string): string {
  return `CNT(${name.slice(0, -SUFFIX.length)})`;
}

/**
 * The record count is generated, not saved: when a sheet uses it, the query
 * carries a calculation that counts rows. Everything else passes through.
 */
export function withRecordCount(
  calcs: Calc[],
  datasource: string,
  sourceName: string,
  sheet: SheetSpec,
): Calc[] {
  const name = recordCountName(sourceName);
  if (calcs.some((c) => c.name === name && c.datasource === datasource)) return calcs;
  if (!JSON.stringify(sheet).includes(`"field":${JSON.stringify(name)}`)) return calcs;
  return [...calcs, { datasource, name, formula: 'COUNT(1)' }];
}

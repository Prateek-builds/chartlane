// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { SheetSpec } from './types';

const hasDimension = (pills: SheetSpec['rows']) => pills.some((pill) => pill.discrete && pill.agg === 'NONE');

/**
 * Tableau's default "compute using" for a quick table calculation: Table (across)
 * whenever the columns hold dimensions (alone or together with rows), Table (down)
 * when only the rows have dimensions.
 */
export function defaultComputeUsing(sheet: SheetSpec | undefined): 'table_across' | 'table_down' {
  if (!sheet) return 'table_down';
  return hasDimension(sheet.columns) ? 'table_across' : 'table_down';
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useStore } from '../store';
import { keepOnlyTargets } from '../viz/tuples';
import type { MarkTuple } from '../viz/tuples';

/** Numbers print rounded (en-US, up to 2 decimals), never as raw floats like 4494008.810000002. */
export function formatCell(cell: unknown): string {
  if (cell === null || cell === undefined) return 'Null';
  if (typeof cell === 'number') {
    return Number.isFinite(cell)
      ? cell.toLocaleString('en-US', { maximumFractionDigits: 2 })
      : String(cell);
  }
  return String(cell);
}

export interface FullData {
  columns: { name: string }[];
  rows: unknown[][];
}

/** The underlying rows of the selected marks (every dimension of the selection filters). */
export async function fetchFullData(selection: {
  field: string;
  values: string[];
  tuples?: MarkTuple[];
}, sheetName?: string): Promise<FullData> {
  const state = useStore.getState();
  const ds = state.workbook.sheets[sheetName ?? state.activeTab]?.datasource ?? '';
  const response = await fetch('/api/datasource-preview', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-ChartLane-Client': 'web' },
    body: JSON.stringify({
      workbook: {
        datasources: state.workbook.datasources,
        calcs: state.workbook.calcs,
        parameters: state.workbook.parameters,
      },
      datasource: ds,
      limit: 200,
      filters: keepOnlyTargets(selection).map((target) => ({
        field: { field: target.field, agg: 'NONE', discrete: true },
        kind: 'categorical',
        values: target.values,
        exclude: false,
      })),
    }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : 'No data to show');
  return { columns: body.columns, rows: body.rows };
}

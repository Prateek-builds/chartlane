// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { QueryResult, SheetSpec } from '../types';

export interface StatusInfo {
  marks: number;
  rows: number;
  columns: number;
  sum: { label: string; value: number } | null;
  ms: number | null;
}

function distinctCombinations(
  result: QueryResult,
  shelf: 'rows' | 'columns',
): number {
  const indices: number[] = [];

  result.columns.forEach((column, index) => {
    if (
      column.shelf === shelf &&
      column.role === 'dimension' &&
      column.discrete
    ) {
      indices.push(index);
    }
  });

  if (indices.length === 0) {
    return 1;
  }

  const combinations = new Set<string>();
  for (const row of result.rows) {
    combinations.add(JSON.stringify(indices.map((index) => row[index])));
  }

  return Math.max(1, combinations.size);
}

function continuousMeasureCount(
  result: QueryResult,
  shelf: 'rows' | 'columns',
): number {
  let count = 0;

  for (const column of result.columns) {
    if (
      column.shelf === shelf &&
      column.role === 'measure' &&
      !column.discrete
    ) {
      count += 1;
    }
  }

  return count;
}

export function statusInfo(
  sheet: SheetSpec,
  result: QueryResult | null,
): StatusInfo {
  if (result === null) {
    return {
      marks: 0,
      rows: 1,
      columns: 1,
      sum: null,
      ms: null,
    };
  }

  const measureIndices: number[] = [];
  result.columns.forEach((column, index) => {
    if (column.role === 'measure') {
      measureIndices.push(index);
    }
  });

  let sum: StatusInfo['sum'] = null;
  if (measureIndices.length === 1) {
    const measureIndex = measureIndices[0];
    const measure = result.columns[measureIndex];

    // A table calculation's values (running totals, percents) are not a sum of the data: say nothing.
    const isTableCalc = [...sheet.rows, ...sheet.columns, ...sheet.measureValues].some(
      (pill) => pill.tableCalc != null && pill.field === measure.field,
    );
    if (!isTableCalc && (measure.agg === 'SUM' || measure.agg === 'COUNT')) {
      let value = 0;
      for (const row of result.rows) {
        const cell = row[measureIndex];
        if (typeof cell === 'number') {
          value += cell;
        }
      }
      sum = { label: measure.name, value };
    }
  }

  const columnMeasureCount = continuousMeasureCount(result, 'columns');
  const rowMeasureCount = continuousMeasureCount(result, 'rows');
  const columnFactor =
    !sheet.dualAxis && columnMeasureCount >= 2 ? columnMeasureCount : 1;
  const rowFactor =
    !sheet.dualAxis && rowMeasureCount >= 2 ? rowMeasureCount : 1;

  return {
    marks: result.rows.length * columnFactor * rowFactor,
    rows: distinctCombinations(result, 'rows') * rowFactor,
    columns: distinctCombinations(result, 'columns') * columnFactor,
    sum,
    ms: result.ms,
  };
}

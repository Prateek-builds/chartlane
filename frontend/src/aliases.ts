// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { QueryResult } from './types';

export function applyAliases(result: QueryResult): QueryResult {
  const aliasesByIndex: Array<{
    index: number;
    aliases: Record<string, string>;
  }> = [];

  result.columns.forEach((column, index) => {
    const aliases = column.alias;
    if (aliases && Object.keys(aliases).length > 0) {
      aliasesByIndex.push({ index, aliases });
    }
  });

  if (aliasesByIndex.length === 0) {
    return result;
  }

  const rows = result.rows.map((row) => {
    const nextRow = [...row];

    for (const { index, aliases } of aliasesByIndex) {
      if (index >= nextRow.length) continue;

      const value = nextRow[index];
      if (value === null) continue;

      const key = String(value);
      if (Object.prototype.hasOwnProperty.call(aliases, key)) {
        nextRow[index] = aliases[key];
      }
    }

    return nextRow;
  });

  return { ...result, rows };
}

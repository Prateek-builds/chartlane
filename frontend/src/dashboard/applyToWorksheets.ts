// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { Filter, SheetSpec } from '../types';

/**
 * Computes the filter copies added by dashboard filter propagation.
 * Returned arrays contain only new filters; the input sheets are never changed.
 */
export function propagatedFilters(
  sheets: Record<string, SheetSpec>,
  sheetNames: string[],
): Record<string, Filter[]> {
  const result: Record<string, Filter[]> = {};
  const includedSheets = new Set(sheetNames);

  for (const sourceName of sheetNames) {
    const source = sheets[sourceName];
    if (!source) {
      continue;
    }

    for (const filter of source.filters) {
      const applyToAll = filter.applyTo === 'all';
      const applyToSelected = filter.applyTo === 'selected';

      if (!filter.show && !applyToAll && !applyToSelected) {
        continue;
      }

      let targets: string[];

      if (applyToAll) {
        targets = sheetNames.filter((targetName) => {
          if (targetName === sourceName) {
            return false;
          }
          const target = sheets[targetName];
          return (
            target !== undefined && target.datasource === source.datasource
          );
        });
      } else if (applyToSelected) {
        targets = [...new Set(filter.applyToSheets ?? [])].filter(
          (targetName) =>
            targetName !== sourceName && includedSheets.has(targetName),
        );
      } else {
        continue;
      }

      for (const targetName of targets) {
        const target = sheets[targetName];
        if (!target) {
          continue;
        }

        const fieldName = filter.field.field;
        const targetOwnsField = target.filters.some(
          (existing) => existing.field.field === fieldName,
        );
        if (targetOwnsField) {
          continue;
        }

        const copy: Filter = {
          ...filter,
          show: false,
          applyTo: 'this',
          applyToSheets: undefined,
        };

        if (!result[targetName]) {
          result[targetName] = [];
        }
        result[targetName].push(copy);
      }
    }
  }

  return result;
}

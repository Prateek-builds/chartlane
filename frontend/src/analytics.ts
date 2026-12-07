// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { Pill, ReferenceLine, SheetSpec } from './types';

export type ReferenceItem = {
  key: string;
  label: string;
  kind: 'line' | 'band' | 'distribution';
  formula: string;
  percentiles?: number[];
};

export const REFERENCE_ITEMS: Array<ReferenceItem> = [
  {
    key: 'refline',
    label: 'Reference Line',
    kind: 'line',
    formula: 'AVERAGE',
  },
  {
    key: 'constant',
    label: 'Constant Line',
    kind: 'line',
    formula: 'CONSTANT',
  },
  {
    key: 'average',
    label: 'Average Line',
    kind: 'line',
    formula: 'AVERAGE',
  },
  {
    key: 'median',
    label: 'Median with Quartiles',
    kind: 'distribution',
    formula: 'MEDIAN',
    percentiles: [25, 50, 75],
  },
  {
    key: 'band',
    label: 'Reference Band',
    kind: 'band',
    formula: 'CONSTANT',
  },
  {
    key: 'distribution',
    label: 'Distribution Band',
    kind: 'distribution',
    formula: 'PERCENTILE',
    percentiles: [25, 75],
  },
  {
    key: 'boxplot',
    label: 'Box Plot',
    kind: 'distribution',
    formula: 'PERCENTILE',
    percentiles: [0, 25, 50, 75, 100],
  },
  {
    key: 'min',
    label: 'Minimum Line',
    kind: 'line',
    formula: 'MIN',
  },
  {
    key: 'max',
    label: 'Maximum Line',
    kind: 'line',
    formula: 'MAX',
  },
  {
    key: 'total',
    label: 'Total Line',
    kind: 'line',
    formula: 'SUM',
  },
];

// Unannotated pill object literals have their agg property widened to string.
// Accept that shape at this boundary while retaining Pill in the sheet model.
type ReferenceFieldInput =
  | Pill
  | (Omit<Pill, 'agg'> & {
      agg: string;
    });

function nextReferenceLineId(lines: ReferenceLine[]): string {
  const usedIds = new Set(lines.map((line) => line.id));
  let index = 1;

  while (usedIds.has(`r${index}`)) {
    index += 1;
  }

  return `r${index}`;
}

export function addReferenceLine(
  sheet: SheetSpec,
  item: ReferenceItem,
  axis: 'rows' | 'columns',
  field?: ReferenceFieldInput | null,
): SheetSpec {
  const existingLines = sheet.referenceLines ?? [];
  const referenceLine: ReferenceLine = {
    id: nextReferenceLineId(existingLines),
    axis,
    kind: item.kind,
    scope: 'table',
    formula: item.formula,
    field: (field ?? null) as Pill | null,
    constant: item.formula === 'CONSTANT' ? 0 : null,
    label: item.key === 'constant' ? 'value' : 'computation',
  };

  if (item.percentiles !== undefined) {
    referenceLine.percentiles = [...item.percentiles];
  }

  return {
    ...sheet,
    referenceLines: [...existingLines, referenceLine],
  };
}

export function removeReferenceLine(sheet: SheetSpec, id: string): SheetSpec {
  return {
    ...sheet,
    referenceLines: (sheet.referenceLines ?? []).filter(
      (line) => line.id !== id,
    ),
  };
}

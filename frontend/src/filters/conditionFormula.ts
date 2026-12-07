// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export type ConditionAgg =
  | 'SUM'
  | 'AVG'
  | 'MIN'
  | 'MAX'
  | 'COUNT'
  | 'COUNTD'
  | 'MEDIAN';

export type ConditionOp = '>' | '>=' | '<' | '<=' | '=' | '<>' | 'between';

export interface ConditionSpec {
  agg: ConditionAgg;
  field: string;
  op: ConditionOp;
  value: number;
  valueTo?: number;
}

const AGG_PATTERN = '(SUM|AVG|MIN|MAX|COUNTD|COUNT|MEDIAN)';
const NUMBER_PATTERN =
  '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?';

const COMPARISON_PATTERN = new RegExp(
  `^\\s*${AGG_PATTERN}\\(\\[([^\\]]+)\\]\\)\\s*` +
    `(>=|<=|<>|>|=|<)\\s*(${NUMBER_PATTERN})\\s*$`,
);

const BETWEEN_PATTERN = new RegExp(
  `^\\s*${AGG_PATTERN}\\(\\[([^\\]]+)\\]\\)\\s*>=\\s*` +
    `(${NUMBER_PATTERN})\\s+AND\\s+${AGG_PATTERN}\\(\\[([^\\]]+)\\]\\)` +
    `\\s*<=\\s*(${NUMBER_PATTERN})\\s*$`,
);

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) {
    throw new Error('Condition values must be finite numbers.');
  }

  return String(value);
}

export function buildCondition({
  agg,
  field,
  op,
  value,
  valueTo,
}: ConditionSpec): string {
  const expression = `${agg}([${field}])`;
  const lowerBound = formatNumber(value);

  if (op === 'between') {
    if (valueTo === undefined) {
      throw new Error('A between condition requires valueTo.');
    }

    return (
      `${expression} >= ${lowerBound} AND ` +
      `${expression} <= ${formatNumber(valueTo)}`
    );
  }

  return `${expression} ${op} ${lowerBound}`;
}

export function parseCondition(formula: string): ConditionSpec | null {
  const betweenMatch = BETWEEN_PATTERN.exec(formula);

  if (betweenMatch) {
    const [, agg, field, rawValue, otherAgg, otherField, rawValueTo] =
      betweenMatch;

    if (agg !== otherAgg || field !== otherField) {
      return null;
    }

    const value = Number(rawValue);
    const valueTo = Number(rawValueTo);
    if (!Number.isFinite(value) || !Number.isFinite(valueTo)) {
      return null;
    }

    return {
      agg: agg as ConditionAgg,
      field,
      op: 'between',
      value,
      valueTo,
    };
  }

  const comparisonMatch = COMPARISON_PATTERN.exec(formula);
  if (!comparisonMatch) {
    return null;
  }

  const [, agg, field, op, rawValue] = comparisonMatch;
  const value = Number(rawValue);
  if (!Number.isFinite(value)) {
    return null;
  }

  return {
    agg: agg as ConditionAgg,
    field,
    op: op as ConditionOp,
    value,
  };
}

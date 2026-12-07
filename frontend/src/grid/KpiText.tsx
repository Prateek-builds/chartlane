// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { CSSProperties } from 'react';
import { formatValue } from '../format';
import { formatWithSpec } from '../formatSpec';
import type {
  FormatSpec,
  QueryResult,
  SheetSpec,
} from '../types';
import './KpiText.css';

interface KpiTextProps {
  sheet: SheetSpec;
  result: QueryResult | null;
}

export function isKpiSheet(
  sheet: SheetSpec,
  result: QueryResult | null,
): boolean {
  if (sheet.marks.type !== 'text' && sheet.marks.type !== 'automatic') {
    return false;
  }
  if (sheet.rows.length !== 0 || sheet.columns.length !== 0) {
    return false;
  }
  if (result === null || result.rows.length !== 1) {
    return false;
  }

  const measureCount = result.columns.filter(
    (column) => column.role === 'measure',
  ).length;
  const hasDimension = result.columns.some(
    (column) => column.role === 'dimension',
  );

  return measureCount === 1 && !hasDimension;
}

export function KpiText({ sheet, result }: KpiTextProps) {
  if (result === null || !isKpiSheet(sheet, result)) {
    return null;
  }

  const measureIndex = result.columns.findIndex(
    (column) => column.role === 'measure',
  );
  const column = result.columns[measureIndex];
  const row = result.rows[0];
  if (column === undefined || row === undefined) {
    return null;
  }

  const value = row[measureIndex];
  const spec: FormatSpec | null | undefined =
    sheet.format[column.name] ??
    sheet.format[column.field] ??
    column.format;
  const text =
    spec === undefined || spec === null
      ? formatValue(value, {})
      : formatWithSpec(value, spec);

  const font = sheet.marks.labelOptions?.font;
  const style: CSSProperties = {
    color: font?.color,
    fontFamily: font?.family,
    fontSize: font?.size ?? 18,
    fontStyle: font?.italic ? 'italic' : 'normal',
    fontWeight: font?.bold === false ? 'normal' : 'bold',
  };

  return (
    <div
      className="xt-kpi"
      data-testid="xt-kpi"
      style={style}
    >
      {text}
    </div>
  );
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { QueryColumn, QueryResult } from '../types';

const EXCEL_FORMULA_PREFIX = /^[=+\-@]/;
const CSV_SPECIAL_CHARACTER = /[",\r\n]/;

type ColumnWithDisplayName = QueryColumn & {
  displayName?: string | null;
};

function columnHeader(column: QueryColumn): string {
  const displayName = (column as ColumnWithDisplayName).displayName;
  return displayName ?? column.name;
}

function encodeCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }

  let text = String(value);
  if (typeof value === 'string' && EXCEL_FORMULA_PREFIX.test(value)) {
    text = `'${text}`;
  }

  if (CSV_SPECIAL_CHARACTER.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function resultToCsv(result: QueryResult): string {
  const lines = [
    result.columns.map((column) => encodeCell(columnHeader(column))).join(','),
  ];

  for (const row of result.rows) {
    lines.push(row.map((value) => encodeCell(value)).join(','));
  }

  return `${lines.join('\r\n')}\r\n`;
}

function safeCsvFilename(filename: string): string {
  const sanitized = filename.replace(/[^A-Za-z0-9 _.-]/g, '_');
  return /\.csv$/i.test(sanitized) ? sanitized : `${sanitized}.csv`;
}

export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob(['\uFEFF', csv], {
    type: 'text/csv;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');

  anchor.href = url;
  anchor.download = safeCsvFilename(filename);
  anchor.style.display = 'none';

  try {
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    URL.revokeObjectURL(url);
  }
}

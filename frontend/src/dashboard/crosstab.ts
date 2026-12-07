// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { Filter, QueryResult } from '../types';

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Excel-readable crosstab (SpreadsheetML 2003: opens in Excel and other spreadsheet tools). */
export function resultToSpreadsheetXml(result: QueryResult, sheetName: string): string {
  const cell = (value: unknown): string => {
    if (value === null || value === undefined) return '<Cell/>';
    if (typeof value === 'number' && Number.isFinite(value)) {
      return `<Cell><Data ss:Type="Number">${value}</Data></Cell>`;
    }
    return `<Cell><Data ss:Type="String">${esc(String(value))}</Data></Cell>`;
  };
  const header = `<Row>${result.columns
    .map((column) => `<Cell><Data ss:Type="String">${esc(column.name)}</Data></Cell>`)
    .join('')}</Row>`;
  const rows = result.rows.map((row) => `<Row>${row.map(cell).join('')}</Row>`).join('');
  const title = esc(sheetName.slice(0, 31).replace(/[\\/?*[\]:]/g, ' ')) || 'Sheet';
  return (
    '<?xml version="1.0"?>' +
    '<?mso-application progid="Excel.Sheet"?>' +
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
    `<Worksheet ss:Name="${title}"><Table>${header}${rows}</Table></Worksheet></Workbook>`
  );
}

export function downloadBlob(filename: string, content: string, mime: string): void {
  const safe = filename.replace(/[^A-Za-z0-9 _.-]/g, '_');
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = safe;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** The viewer's current categorical filters in the form the server renderer reads (`filters` query). */
export function quickFiltersJson(filters: Filter[]): string {
  const seen = new Set<string>();
  const out: { field: string; values: (string | number | boolean)[]; exclude: boolean }[] = [];
  for (const filter of filters) {
    if (filter.kind !== 'categorical' || !filter.values) continue;
    if (filter.values.length === 0 && filter.exclude) continue; // "all values": nothing to restrict
    const entry = {
      field: filter.field.field,
      values: filter.values as (string | number | boolean)[],
      exclude: Boolean(filter.exclude),
    };
    const key = JSON.stringify(entry);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(entry);
    }
  }
  return out.length ? JSON.stringify(out) : '';
}

export type DownloadAction =
  | { kind: 'server'; format: 'png' | 'pdf' }
  | { kind: 'print' }
  | { kind: 'sheet'; format: 'data' | 'crosstab'; sheet: string }
  | { kind: 'choose'; format: 'data' | 'crosstab'; sheets: string[] }
  | { kind: 'none' };

/** What a Download button does, from its format, the dashboard's sheets and whether a server view is open. */
export function planDownload(
  zone: { format?: 'image' | 'pdf' | 'crosstab' | 'data'; target?: { sheet?: string } },
  sheetNames: string[],
  serverView: boolean,
): DownloadAction {
  const format = zone.format ?? 'data';
  if (format === 'image' || format === 'pdf') {
    return serverView ? { kind: 'server', format: format === 'image' ? 'png' : 'pdf' } : { kind: 'print' };
  }
  const sheets = zone.target?.sheet ? [zone.target.sheet] : sheetNames;
  if (sheets.length === 0) return { kind: 'none' };
  if (sheets.length === 1) return { kind: 'sheet', format, sheet: sheets[0] };
  return { kind: 'choose', format, sheets };
}

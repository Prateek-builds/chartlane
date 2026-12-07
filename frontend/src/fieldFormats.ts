// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { Datasource, SheetSpec } from './types';

/**
 * Default Properties > Number / Date Format of a field apply wherever the sheet has no format of its own for it.
 * Only the copy used for drawing is changed; the sheet in the workbook keeps just what the user set on it.
 */
export function withFieldFormats(sheet: SheetSpec, datasources: Datasource[]): SheetSpec {
  const fields = datasources.find((item) => item.id === sheet.datasource)?.fields;
  if (!fields) return sheet;
  let format: SheetSpec['format'] | null = null;
  for (const [name, meta] of Object.entries(fields)) {
    if (!meta?.format || Object.keys(meta.format).length === 0 || sheet.format[name]) continue;
    format ??= { ...sheet.format };
    format[name] = meta.format;
  }
  return format ? { ...sheet, format } : sheet;
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { emptySheet, emptyWorkbook } from '../../types';
import type { DashboardSpec, SheetSpec, Workbook } from '../../types';

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(source: UnknownRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(source, key);
}

function arrayOrDefault<T>(value: unknown, fallback: T[]): T[] {
  return Array.isArray(value) ? (value as T[]) : fallback;
}

function normalizeSheet(source: UnknownRecord): SheetSpec {
  const datasource =
    typeof source.datasource === 'string' ? source.datasource : '';
  const defaults = emptySheet(datasource);
  const normalized: UnknownRecord = { ...source };

  for (const [key, defaultValue] of Object.entries(defaults) as Array<
    [string, unknown]
  >) {
    if (!hasOwn(source, key)) {
      normalized[key] = defaultValue;
    }
  }

  // Marks and totals are nested parts of SheetSpec. Merge partial objects so
  // imported documents retain their values while gaining every required key.
  if (isRecord(source.marks)) {
    normalized.marks = { ...defaults.marks, ...source.marks };
  }

  if (isRecord(source.totals)) {
    normalized.totals = { ...defaults.totals, ...source.totals };
  }

  return normalized as unknown as SheetSpec;
}

export function normalizeWorkbook(content: unknown): Workbook {
  const fallback = emptyWorkbook('');
  if (!isRecord(content)) return fallback;

  const sheets: Record<string, SheetSpec> = {};
  if (isRecord(content.sheets)) {
    for (const [name, value] of Object.entries(content.sheets)) {
      if (isRecord(value)) {
        sheets[name] = normalizeSheet(value);
      }
    }
  }

  const dashboards: Record<string, DashboardSpec> = {};
  if (isRecord(content.dashboards)) {
    for (const [name, value] of Object.entries(content.dashboards)) {
      if (isRecord(value)) {
        dashboards[name] = { ...value } as unknown as DashboardSpec;
      }
    }
  }

  return {
    chartlane: typeof content.chartlane === 'string' ? content.chartlane : fallback.chartlane,
    name: typeof content.name === 'string' ? content.name : fallback.name,
    datasources: arrayOrDefault(content.datasources, fallback.datasources),
    calcs: arrayOrDefault(content.calcs, fallback.calcs),
    parameters: arrayOrDefault(content.parameters, fallback.parameters),
    sheets,
    dashboards,
    order: arrayOrDefault(content.order, fallback.order),
  };
}

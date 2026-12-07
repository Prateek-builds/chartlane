// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { serverWorkbookId } from './api';
import type { Field, Pill, ScalarValue, SheetSpec, Workbook } from './types';

export async function fetchFilterValues(
  workbook: Workbook,
  sheet: SheetSpec,
  pill: Pill,
  mode: 'relevant' | 'context' | 'database' = 'database',
  limit = 1000,
): Promise<{ values: ScalarValue[]; hasNull: boolean; truncated: boolean }> {
  const workbookId = serverWorkbookId();
  const response = await fetch('/api/filter-values', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-ChartLane-Client': 'web',
    },
    credentials: 'include',
    body: JSON.stringify({
      workbook,
      sheet,
      pill,
      mode,
      limit,
      ...(workbookId !== null ? { workbookId } : {}),
    }),
  });

  if (!response.ok) {
    let detail =
      response.statusText || `Filter values request failed (${response.status})`;
    try {
      const body = (await response.json()) as { detail?: unknown } | null;
      if (typeof body?.detail === 'string') {
        detail = body.detail;
      } else if (body?.detail !== undefined) {
        detail = String(body.detail);
      }
    } catch {
      // Retain the HTTP fallback when the error body is absent or invalid.
    }
    throw new Error(detail);
  }

  return (await response.json()) as {
    values: ScalarValue[];
    hasNull: boolean;
    truncated: boolean;
  };
}

export async function fetchWorkbookFields(
  workbook: Workbook,
  datasourceId: string,
): Promise<Field[]> {
  const workbookId = serverWorkbookId();
  const response = await fetch('/api/workbook-fields', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-ChartLane-Client': 'web',
    },
    credentials: 'include',
    body: JSON.stringify({
      workbook,
      datasource: datasourceId,
      ...(workbookId !== null ? { workbookId } : {}),
    }),
  });

  if (!response.ok) {
    let detail =
      response.statusText || `Workbook fields request failed (${response.status})`;
    try {
      const body = (await response.json()) as { detail?: unknown } | null;
      if (typeof body?.detail === 'string') {
        detail = body.detail;
      } else if (body?.detail !== undefined) {
        detail = String(body.detail);
      }
    } catch {
      // Retain the HTTP fallback when the error body is absent or invalid.
    }
    throw new Error(detail);
  }

  return (await response.json()) as Field[];
}

export function memberStrings(
  values: ScalarValue[],
  hasNull: boolean,
): string[] {
  const members = values.map((value) => String(value));
  if (hasNull) {
    members.push('Null');
  }
  return members;
}

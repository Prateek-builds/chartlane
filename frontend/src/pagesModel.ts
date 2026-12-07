// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { PagesUi, QueryResult } from './types';

type PageEntry = {
  page?: string | number | null;
  trail?: boolean;
};

export function pageColumnIndex(result: QueryResult): number {
  return result.columns.findIndex((column) => column.shelf === 'pages');
}

export function pageValues(result: QueryResult): Array<string | number> {
  if (result.pages) {
    return result.pages.values.slice();
  }

  const columnIndex = pageColumnIndex(result);
  if (columnIndex < 0) {
    return [];
  }

  const values: Array<string | number> = [];
  const seen = new Set<string | number>();

  for (const row of result.rows) {
    const value = row[columnIndex];
    if (typeof value !== 'string' && typeof value !== 'number') {
      continue;
    }
    if (!seen.has(value)) {
      seen.add(value);
      values.push(value);
    }
  }

  return values;
}

function filterPageEntries<T extends PageEntry>(
  entries: T[],
  shownPages: Array<string | number>,
  currentPage: string | number | undefined,
  showHistory: boolean,
): T[] {
  const shown = new Set(shownPages.map((value) => String(value)));
  const current = currentPage === undefined ? undefined : String(currentPage);

  return entries
    .filter((entry) => {
      if (entry.page === null || entry.page === undefined) {
        return true;
      }
      return shown.has(String(entry.page));
    })
    .map((entry) => ({
      ...entry,
      trail:
        showHistory &&
        entry.page !== null &&
        entry.page !== undefined &&
        String(entry.page) !== current,
    }));
}

export function rowsForPage(
  result: QueryResult,
  index: number,
  history?: PagesUi['history'],
): { result: QueryResult; trail: boolean[] } {
  const columnIndex = pageColumnIndex(result);
  if (columnIndex < 0) {
    return {
      result,
      trail: result.rows.map(() => false),
    };
  }

  const pageColumn = result.columns[columnIndex];
  const values = pageValues(result);
  const pageByValue = new Map<string | number, number>();
  values.forEach((value, page) => {
    if (!pageByValue.has(value)) {
      pageByValue.set(value, page);
    }
  });

  const candidates: Array<{
    row: QueryResult['rows'][number];
    page: number;
    order: number;
  }> = [];

  result.rows.forEach((row, order) => {
    const value = row[columnIndex];
    if (typeof value !== 'string' && typeof value !== 'number') {
      return;
    }

    const page = pageByValue.get(value);
    if (page !== undefined) {
      candidates.push({ row, page, order });
    }
  });

  const showHistory = history?.show === true;
  let firstPage = index;

  if (history?.show) {
    firstPage = 0;
    if (history.mode === 'trails' && typeof history.length === 'number') {
      firstPage = Math.max(0, index - history.length + 1);
    }
  }

  const selected = candidates
    .filter(({ page }) => page >= firstPage && page <= index)
    .sort((a, b) => a.page - b.page || a.order - b.order);

  const columns: QueryResult['columns'] = showHistory
    ? [
        ...result.columns,
        {
          key: '__page',
          name: pageColumn.name,
          field: pageColumn.field,
          shelf: 'detail',
          type: 'string',
          role: 'dimension',
          discrete: true,
          agg: 'NONE',
        },
      ]
    : result.columns;

  const currentPage = values[index];
  const shownPages = values.filter(
    (_, page) => page >= firstPage && page <= index,
  );

  const pagedResult: QueryResult = {
    ...result,
    columns,
    rows: selected.map(({ row }) =>
      showHistory ? [...row, row[columnIndex]] : row,
    ),
    pages: result.pages,
  };

  if (result.trendLines !== undefined) {
    pagedResult.trendLines = filterPageEntries(
      result.trendLines,
      shownPages,
      currentPage,
      showHistory,
    );
  }

  if (result.forecast !== undefined) {
    pagedResult.forecast =
      result.forecast === null
        ? null
        : filterPageEntries(
            result.forecast,
            shownPages,
            currentPage,
            showHistory,
          );
  }

  return {
    result: pagedResult,
    trail: selected.map(({ page }) => showHistory && page < index),
  };
}

export function nextIndex(
  count: number,
  index: number,
  dir: 1 | -1,
  wrap: boolean,
): number {
  if (count <= 0) {
    return 0;
  }

  const next = index + dir;
  if (wrap) {
    return ((next % count) + count) % count;
  }

  return Math.max(0, Math.min(count - 1, next));
}

export function speedMs(speed?: 'slow' | 'normal' | 'fast'): number {
  switch (speed) {
    case 'slow':
      return 1500;
    case 'fast':
      return 350;
    case 'normal':
    default:
      return 800;
  }
}

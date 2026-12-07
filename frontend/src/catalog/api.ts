// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type {
  CatalogFilter,
  CatalogUsageQuery,
  LineageDirection,
  LineageResponse,
  SearchResponse,
  UsageResponse,
} from './types';

const DEFAULT_SEARCH_LIMIT = 50;

type QueryEntry = [string, string | number | undefined];

function queryString(entries: QueryEntry[]): string {
  const parts: string[] = [];

  for (const [key, value] of entries) {
    if (value === undefined) {
      continue;
    }
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }

  return parts.length === 0 ? '' : `?${parts.join('&')}`;
}

function detailMessage(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null || !('detail' in payload)) {
    return undefined;
  }

  const detail = (payload as { detail?: unknown }).detail;
  if (typeof detail === 'string') {
    return detail;
  }
  if (detail === undefined) {
    return undefined;
  }

  try {
    return JSON.stringify(detail) ?? String(detail);
  } catch {
    return String(detail);
  }
}

async function request<T>(path: string): Promise<T> {
  const response = await fetch(path, {
    method: 'GET',
    credentials: 'include',
    headers: {
      'X-ChartLane-Client': 'web',
    },
  });

  if (!response.ok) {
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = undefined;
    }

    const fallback =
      response.statusText || `Catalogue request failed with status ${response.status}`;
    throw new Error(detailMessage(payload) || fallback);
  }

  return (await response.json()) as T;
}

export async function searchCatalog(
  query: string,
  type?: CatalogFilter,
  limit: number = DEFAULT_SEARCH_LIMIT,
): Promise<SearchResponse> {
  const path = `/api/catalog/search${queryString([
    ['q', query],
    ['type', type === undefined || type === 'all' ? undefined : type],
    ['limit', limit],
  ])}`;

  return request<SearchResponse>(path);
}

export async function catalogUsage(
  query: CatalogUsageQuery,
): Promise<UsageResponse> {
  const path = `/api/catalog/usage${queryString([
    ['table', query.table],
    ['field', query.field],
    ['datasource', query.datasource],
  ])}`;

  return request<UsageResponse>(path);
}

export async function catalogLineage(
  node: string,
  direction: LineageDirection,
  depth?: number,
): Promise<LineageResponse> {
  const path = `/api/catalog/lineage${queryString([
    ['node', node],
    ['direction', direction],
    ['depth', depth],
  ])}`;

  return request<LineageResponse>(path);
}

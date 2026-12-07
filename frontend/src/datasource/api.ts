// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type {
  ConnectionForm,
  ConnectorKind,
  CreateDatasourceResponse,
  CreatedDatasource,
  DatasourceDraft,
  ExtractMode,
  ExtractRun,
  ExtractRunResponse,
  ExtractSettings,
  PreviewResult,
  PublishedListResponse,
  TableInfo,
  TablesResponse,
  TestConnectionResult,
  WorkbookDatasource,
} from './types';

const PUBLISHED_LIMIT = 50;
const CLIENT_HEADERS = {
  'X-ChartLane-Client': 'web',
};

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

async function errorMessage(response: Response): Promise<string> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = undefined;
  }

  return (
    detailMessage(payload) ||
    response.statusText ||
    `Request failed with status ${response.status}`
  );
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: 'include',
  });

  if (!response.ok) {
    throw new Error(await errorMessage(response));
  }

  return (await response.json()) as T;
}

function get<T>(path: string): Promise<T> {
  return request<T>(path, {
    method: 'GET',
    headers: { ...CLIENT_HEADERS },
  });
}

function post<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    headers: {
      ...CLIENT_HEADERS,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

export function fetchKinds(): Promise<ConnectorKind[]> {
  return get<ConnectorKind[]>('/api/connect/kinds');
}

export function testConnection(
  connection: ConnectionForm,
): Promise<TestConnectionResult> {
  return post<TestConnectionResult>('/api/connect/test', { connection });
}

export async function fetchTables(
  connection: ConnectionForm,
): Promise<TableInfo[]> {
  const response = await post<TablesResponse>('/api/connect/tables', {
    connection,
  });
  return response.tables;
}

export function previewData(
  connection: ConnectionForm,
  table: string,
  customSql: string,
  parameters: Record<string, unknown> = {},
  limit = 100,
): Promise<PreviewResult> {
  return post<PreviewResult>('/api/connect/preview', {
    connection,
    table,
    customSql,
    parameters,
    limit,
  });
}

export async function createDatasource(
  draft: DatasourceDraft,
): Promise<CreatedDatasource> {
  const response = await post<CreateDatasourceResponse>(
    '/api/connect/datasources',
    draft,
  );
  return response.datasource;
}

export function runExtract(
  datasource: WorkbookDatasource,
  settings: ExtractSettings,
): Promise<ExtractRun>;
export function runExtract(
  datasource: WorkbookDatasource,
  mode: ExtractMode,
  key?: string,
): Promise<ExtractRun>;
export async function runExtract(
  datasource: WorkbookDatasource,
  modeOrSettings: ExtractMode | ExtractSettings,
  key = '',
): Promise<ExtractRun> {
  const settings: ExtractSettings =
    typeof modeOrSettings === 'string'
      ? { mode: modeOrSettings, key }
      : modeOrSettings;

  const response = await post<ExtractRunResponse>('/api/connect/extract', {
    datasource,
    mode: settings.mode,
    key: settings.key,
  });
  return response.run;
}

export function uploadFile(file: File, options: { interpreter?: boolean } = {}): Promise<WorkbookDatasource> {
  const body = new FormData();
  body.append('file', file);
  if (options.interpreter) body.append('interpreter', 'true');

  // Do not set Content-Type: the browser must add the multipart boundary.
  return request<WorkbookDatasource>('/api/datasources/upload', {
    method: 'POST',
    headers: { ...CLIENT_HEADERS },
    body,
  });
}

export function listPublished(q: string): Promise<PublishedListResponse> {
  const query = encodeURIComponent(q);
  return get<PublishedListResponse>(
    `/api/server/datasources?q=${query}&limit=${PUBLISHED_LIMIT}`,
  );
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type {
  ExtractMode,
  ExtractRun,
  ExtractRunResponse,
  PreviewResult,
  WorkbookDatasource,
} from './types';
import type {
  CreatedDatasourceWithModel,
  CredentialsStatus,
  DatasourceDraftPublished,
  DatasourceDraftWithModel,
  ExtractFileAction,
  ExtractOptions,
  PreviewModelRequest,
  PublishResult,
} from './types2';

const CLIENT_HEADERS = {
  'X-ChartLane-Client': 'web',
};

interface PublishedDraftResponse {
  draft: DatasourceDraftPublished;
}

interface PublishResultPayload {
  id: string | number;
  revision: number;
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

  // Credential updates and deletions deliberately have no response body.
  if (response.status === 204) {
    return undefined as T;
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

function put<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: 'PUT',
    headers: {
      ...CLIENT_HEADERS,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

function publishResult(payload: PublishResultPayload): PublishResult {
  return {
    id: String(payload.id),
    revision: payload.revision,
  };
}

function credentialsPath(key: string): string {
  return `/api/connect/credentials/${encodeURIComponent(key)}`;
}

/** Create a datasource, including its two-layer model and keyed connections. */
export async function createDatasource(
  draft: DatasourceDraftWithModel,
): Promise<CreatedDatasourceWithModel> {
  // the server answers {datasource: {...}}; hand back the datasource itself, as api.createDatasource does
  const response = await post<{ datasource: CreatedDatasourceWithModel }>('/api/connect/datasources', draft);
  return response.datasource;
}

/** Preview a logical table or a relationship without creating a datasource. */
export function previewModel({
  model,
  connections,
  logicalId,
  relationshipIndex,
  limit = 100,
}: PreviewModelRequest): Promise<PreviewResult> {
  return post<PreviewResult>('/api/connect/model/preview', {
    model,
    connections,
    ...(logicalId !== undefined ? { logicalId } : {}),
    ...(relationshipIndex !== undefined ? { relationshipIndex } : {}),
    limit,
  });
}

export async function fetchPublishedDraft(
  id: string | number,
): Promise<DatasourceDraftPublished> {
  const path = `/api/connect/published/${encodeURIComponent(String(id))}`;
  const response = await get<PublishedDraftResponse>(path);
  return response.draft;
}

export async function publishRevision(
  id: string | number,
  draft: DatasourceDraftPublished,
  comment: string,
): Promise<PublishResult> {
  const path = `/api/connect/published/${encodeURIComponent(
    String(id),
  )}/revision`;
  const response = await post<PublishResultPayload>(path, { draft, comment });
  return publishResult(response);
}

export async function publishNew(
  draft: DatasourceDraftPublished,
  projectId: number,
  name: string,
  comment: string,
): Promise<PublishResult> {
  const response = await post<PublishResultPayload>('/api/connect/published', {
    draft,
    projectId,
    name,
    comment,
  });
  return publishResult(response);
}

export async function uploadExtractFile(
  datasourceId: string,
  action: ExtractFileAction,
  file: File,
): Promise<ExtractRun> {
  const body = new FormData();
  body.append('datasource_id', datasourceId);
  body.append('action', action);
  body.append('file', file);

  // Do not set Content-Type: the browser must add the multipart boundary.
  const response = await request<ExtractRunResponse>('/api/connect/extract/file', {
    method: 'POST',
    headers: { ...CLIENT_HEADERS },
    body,
  });
  return response.run;
}

export function getCredentialsStatus(key: string): Promise<CredentialsStatus> {
  return get<CredentialsStatus>(credentialsPath(key));
}

export async function saveCredentials(
  key: string,
  user: string,
  password: string,
): Promise<void> {
  await put<unknown>(credentialsPath(key), { user, password });
}

export async function deleteCredentials(key: string): Promise<void> {
  await request<unknown>(credentialsPath(key), {
    method: 'DELETE',
    headers: { ...CLIENT_HEADERS },
  });
}

export async function runExtractWithOptions(
  datasource: WorkbookDatasource,
  mode: ExtractMode,
  key: string,
  options: ExtractOptions,
): Promise<ExtractRun> {
  const response = await post<ExtractRunResponse>('/api/connect/extract', {
    datasource,
    mode,
    key,
    options,
  });
  return response.run;
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { saveCredentials } from './datasource/api2';
import { withCredentialsPrompt } from './datasource/credentials';
import type {
  Calc,
  CalcValidation,
  Datasource,
  DatasourceKind,
  Field,
  FunctionInfo,
  Parameter,
  ParameterValue,
  QueryResult,
  SheetSpec,
  Workbook,
} from './types';

export interface HealthResponse {
  ok: boolean;
}

export interface ConnectDatasourceRequest {
  kind: 'postgres' | 'mysql' | 'trino' | 'duckdb';
  url: string;
  table?: string;
  sql?: string;
  mode: DatasourceKind;
}

export type QueryWorkbook = Pick<
  Workbook,
  'datasources' | 'calcs' | 'parameters'
>;

export interface RunQueryRequest {
  workbook: QueryWorkbook;
  sheet: SheetSpec;
  parameterValues: Record<string, ParameterValue>;
  /** Selection payloads are sheet/action specific and are passed through unchanged. */
  selection?: unknown;
  workbookId?: number;
}

export interface ValidateCalcRequest {
  datasource: string;
  formula: string;
  calcs: Calc[];
  parameters: Parameter[];
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    Object.setPrototypeOf(this, ApiError.prototype);
  }
}

function serializePayload(payload: unknown): string | null {
  try {
    return JSON.stringify(payload) ?? null;
  } catch {
    return null;
  }
}

function datasourceUnreachableMessage(payload: unknown): string | null {
  if (payload === null || typeof payload !== 'object') {
    return null;
  }

  const detail = payload as Record<string, unknown>;
  if (detail.code !== 'datasource_unreachable') {
    return null;
  }

  const datasource = detail.datasource;
  const message = detail.message;
  if (typeof datasource !== 'string' || typeof message !== 'string') {
    return null;
  }

  const technical = detail.technical;
  const technicalSuffix =
    typeof technical === 'string' && technical.length > 0
      ? ` (${technical})`
      : '';

  return `${datasource}: ${message}${technicalSuffix}`;
}

function payloadMessage(payload: unknown): string | null {
  if (typeof payload === 'string') {
    return payload;
  }
  if (payload === null || typeof payload !== 'object') {
    return null;
  }

  const body = payload as Record<string, unknown>;
  const directUnreachable = datasourceUnreachableMessage(body);
  if (directUnreachable !== null) {
    return directUnreachable;
  }
  const nestedUnreachable = datasourceUnreachableMessage(body.detail);
  if (nestedUnreachable !== null) {
    return nestedUnreachable;
  }

  for (const key of ['message', 'detail', 'error']) {
    const value = body[key];
    if (typeof value === 'string') {
      return value;
    }
    if (value !== null && typeof value === 'object') {
      const nestedMessage = (value as Record<string, unknown>).message;
      if (typeof nestedMessage === 'string') {
        return nestedMessage;
      }
      const serialized = serializePayload(value);
      if (serialized) {
        return serialized;
      }
    }
  }

  return serializePayload(payload);
}

async function errorMessage(response: Response): Promise<string> {
  const fallback =
    response.statusText || `Request failed with status ${response.status}`;

  try {
    let payload: unknown;

    // Reading text first allows both JSON and plain-text server errors. The
    // fallback also keeps lightweight fetch mocks without text() working.
    if (typeof response.text === 'function') {
      const text = await response.text();
      if (!text) {
        return fallback;
      }
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        payload = text;
      }
    } else {
      payload = await response.json();
    }

    return payloadMessage(payload) || fallback;
  } catch {
    return fallback;
  }
}

async function request<T>(url: string, init: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
    'X-ChartLane-Client': 'web',
  };
  const response = await fetch(url, {
    ...init,
    credentials: 'include',
    headers,
  });

  if (!response.ok) {
    if (response.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('chartlane:unauthorized'));
    }
    throw new ApiError(response.status, await errorMessage(response));
  }

  if (response.status === 204) {
    return undefined as unknown as T;
  }

  return (await response.json()) as T;
}

function jsonRequest<T>(
  url: string,
  method: 'GET' | 'POST' | 'PUT',
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  const init: RequestInit = { method, headers };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  return request<T>(url, init);
}

let serverWorkbookIdOverride: number | null = null;

export function setServerWorkbookId(id: number | null): void {
  serverWorkbookIdOverride = id;
}

export function serverWorkbookId(): number | null {
  if (serverWorkbookIdOverride !== null) {
    return serverWorkbookIdOverride;
  }

  try {
    const value = new URLSearchParams(window.location.search).get('server');
    if (value === null || !/^\d+$/.test(value)) {
      return null;
    }
    return Number(value);
  } catch {
    return null;
  }
}

interface ServerWorkbookDetail {
  id?: number;
  name: string;
  projectId: number;
}

interface ServerWorkbookPublishResponse {
  id: number;
  name?: string;
  projectId?: number;
}

const serverWorkbookDetailCache = new Map<number, ServerWorkbookDetail>();

function getServerWorkbookDetail(
  workbookId: number,
): Promise<ServerWorkbookDetail> {
  const cached = serverWorkbookDetailCache.get(workbookId);
  if (cached !== undefined) {
    return Promise.resolve(cached);
  }

  return jsonRequest<ServerWorkbookDetail>(
    `/api/server/workbooks/${workbookId}`,
    'GET',
  ).then((detail) => {
    serverWorkbookDetailCache.set(workbookId, detail);
    return detail;
  });
}

function returnedServerWorkbookName(payload: unknown): string | null {
  if (payload === null || typeof payload !== 'object') {
    return null;
  }

  const name = (payload as Record<string, unknown>).name;
  return typeof name === 'string' ? name : null;
}

function updateServerWorkbookLocation(workbookId: number): void {
  try {
    const href = window.location.href;
    if (typeof href === 'string' && href.length > 0) {
      const url = new URL(href);
      url.searchParams.set('server', String(workbookId));
      window.history.replaceState(null, '', url.toString());
      return;
    }

    // Keep lightweight browser-like environments working as well. Browsers
    // normally take the href branch above.
    const search = new URLSearchParams(window.location.search);
    search.set('server', String(workbookId));
    window.history.replaceState(null, '', `?${search.toString()}`);
  } catch {
    // The workbook was published successfully. Unavailable or restricted
    // browser history APIs must not turn that success into a failed save.
  }
}

export function health(): Promise<HealthResponse> {
  return jsonRequest<HealthResponse>('/api/health', 'GET');
}

export function listDatasources(): Promise<Datasource[]> {
  return jsonRequest<Datasource[]>('/api/datasources', 'GET');
}

export function uploadDatasource(file: File): Promise<Datasource> {
  const form = new FormData();
  form.append('file', file);

  // Do not set Content-Type manually: the browser must add the multipart
  // boundary used by the server to parse the upload.
  return request<Datasource>('/api/datasources/upload', {
    method: 'POST',
    headers: { Accept: 'application/json' },
    body: form,
  });
}

export function connectDatasource(
  body: ConnectDatasourceRequest,
): Promise<Datasource> {
  return jsonRequest<Datasource>(
    '/api/datasources/connect',
    'POST',
    body,
  );
}

/** The name of a stored data source's table, to read in a Custom SQL query or a Pivot. */
export async function getDatasourceRelation(dsId: string): Promise<string> {
  const result = await jsonRequest<{ relation: string }>(`/api/datasources/${encodeURIComponent(dsId)}/relation`, 'GET');
  return result.relation;
}

/** Preview Results of a query over a stored data source (nothing is saved). */
export function previewDatasourceQuery(
  dsId: string,
  sql: string,
): Promise<{ columns: { name: string; type: string }[]; rows: unknown[][]; truncated: boolean; ms: number }> {
  return jsonRequest(`/api/datasources/${encodeURIComponent(dsId)}/query/preview`, 'POST', { sql });
}

/** Save a query over a stored data source as a new data source (Custom SQL, Pivot). */
export function createDatasourceFromQuery(dsId: string, sql: string, name: string): Promise<Datasource> {
  return jsonRequest<Datasource>(`/api/datasources/${encodeURIComponent(dsId)}/query`, 'POST', { sql, name });
}

export function getFields(dsId: string): Promise<Field[]> {
  return jsonRequest<Field[]>(
    `/api/datasources/${encodeURIComponent(dsId)}/fields`,
    'GET',
  );
}

type CredentialsPrompter = (key: string) => Promise<{
  user: string;
  password: string;
} | null>;

let credentialsPrompter: CredentialsPrompter | null = null;

export function setCredentialsPrompter(
  fn: CredentialsPrompter | null,
): void {
  credentialsPrompter = fn;
}

export function runQuery(requestBody: RunQueryRequest): Promise<QueryResult> {
  const workbookId = serverWorkbookId();
  const request = (): Promise<QueryResult> => {
    if (workbookId !== null && requestBody.workbookId === undefined) {
      return jsonRequest<QueryResult>('/api/query', 'POST', {
        ...requestBody,
        workbookId,
      });
    }

    return jsonRequest<QueryResult>('/api/query', 'POST', requestBody);
  };

  if (credentialsPrompter === null) {
    return request();
  }

  return withCredentialsPrompt(
    () => request(),
    credentialsPrompter,
    saveCredentials,
  );
}

export function validateCalc(
  requestBody: ValidateCalcRequest,
): Promise<CalcValidation> {
  return jsonRequest<CalcValidation>(
    '/api/calc/validate',
    'POST',
    requestBody,
  );
}

export function listFunctions(): Promise<FunctionInfo[]> {
  return jsonRequest<FunctionInfo[]>('/api/functions', 'GET');
}

export function listWorkbooks(): Promise<string[]> {
  return jsonRequest<string[]>('/api/workbooks', 'GET');
}

export function getWorkbook(name: string): Promise<Workbook> {
  const workbookId = serverWorkbookId();
  if (workbookId !== null) {
    return jsonRequest<Workbook>(
      `/api/server/workbooks/${workbookId}/content`,
      'GET',
    );
  }

  return jsonRequest<Workbook>(
    `/api/workbooks/${encodeURIComponent(name)}`,
    'GET',
  );
}

let savedLocation: string | null = null;

/** Where the last save put a NEW workbook (a project name), once, so the UI can say so. */
export function takeSavedLocation(): string | null {
  const where = savedLocation;
  savedLocation = null;
  return where;
}

export async function saveWorkbook(
  name: string,
  wb: Workbook,
): Promise<Workbook> {
  const workbookId = serverWorkbookId();
  if (workbookId !== null) {
    const detail = await getServerWorkbookDetail(workbookId);
    const trimmedName = name.trim();

    if (trimmedName === detail.name) {
      const saved = await jsonRequest<unknown>(
        `/api/server/workbooks/${workbookId}/content`,
        'PUT',
        { content: wb, comment: 'Saved from the editor' },
      );

      const returnedName = returnedServerWorkbookName(saved);
      if (returnedName !== null) {
        serverWorkbookDetailCache.set(workbookId, {
          ...detail,
          name: returnedName,
        });
      }

      return wb;
    }

    const published = await jsonRequest<ServerWorkbookPublishResponse>(
      '/api/server/workbooks/publish',
      'POST',
      {
        name: trimmedName,
        projectId: detail.projectId,
        content: wb,
        comment: 'Saved from the editor (Save As)',
      },
    );

    const newId = published.id;
    setServerWorkbookId(newId);
    updateServerWorkbookLocation(newId);
    serverWorkbookDetailCache.set(newId, {
      ...published,
      id: newId,
      name: typeof published.name === 'string' ? published.name : trimmedName,
      projectId:
        typeof published.projectId === 'number'
          ? published.projectId
          : detail.projectId,
    });

    return wb;
  }

  const url = `/api/workbooks/${encodeURIComponent(name)}`;
  try {
    return await jsonRequest<Workbook>(url, 'PUT', wb);
  } catch (error) {
    // A new workbook on a server needs a project: use the user's default one.
    if (!(error instanceof ApiError) || error.status !== 422 || !/projectId is required/i.test(error.message)) {
      throw error;
    }
    const projects = await jsonRequest<Array<{ id: number; name: string; parentId: number | null; capabilities?: string[] }>>(
      '/api/server/projects',
      'GET',
    );
    const top = projects.filter((p) => p.parentId === null);
    const choice =
      top.find((p) => p.name.toLowerCase() === 'default') ??
      top.find((p) => (p.capabilities ?? []).some((c) => /write|publish/i.test(c))) ??
      top[0] ??
      projects[0];
    if (!choice) {
      throw new Error('There is no project to save the workbook in. Create a project on the server first, then save again.');
    }
    const saved = await jsonRequest<Workbook>(`${url}?projectId=${choice.id}`, 'PUT', wb);
    savedLocation = choice.name;
    return saved;
  }
}

const QUERY_CACHE_LIMIT = 50;
const queryCache = new Map<string, QueryResult>();
const inFlightQueries = new Map<string, Promise<QueryResult>>();

function cacheResult(key: string, result: QueryResult): void {
  // Reinserting an existing key also marks it as most recently used.
  queryCache.delete(key);
  queryCache.set(key, result);

  while (queryCache.size > QUERY_CACHE_LIMIT) {
    const oldestKey = queryCache.keys().next().value as string | undefined;
    if (oldestKey === undefined) {
      break;
    }
    queryCache.delete(oldestKey);
  }
}

/**
 * Runs a query with successful-result memoisation. Cache hits refresh LRU
 * recency, concurrent identical requests share one promise, and failures are
 * never cached so they can be retried.
 */
export function runQueryCached(
  requestBody: RunQueryRequest,
): Promise<QueryResult> {
  const key = JSON.stringify(requestBody);

  if (queryCache.has(key)) {
    const cached = queryCache.get(key) as QueryResult;
    queryCache.delete(key);
    queryCache.set(key, cached);
    return Promise.resolve(cached);
  }

  const pending = inFlightQueries.get(key);
  if (pending) {
    return pending;
  }

  const queryPromise = runQuery(requestBody).then(
    (result) => {
      cacheResult(key, result);
      inFlightQueries.delete(key);
      return result;
    },
    (error: unknown) => {
      inFlightQueries.delete(key);
      throw error;
    },
  );

  inFlightQueries.set(key, queryPromise);
  return queryPromise;
}

/** Clears completed query results, primarily for workbook changes and tests. */
export function clearRunQueryCache(): void {
  queryCache.clear();
}

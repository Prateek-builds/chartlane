// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDatasource,
  deleteCredentials,
  fetchPublishedDraft,
  getCredentialsStatus,
  publishNew,
  publishRevision,
  runExtractWithOptions,
  saveCredentials,
  uploadExtractFile,
} from './api2';
import type { WorkbookDatasource } from './types';
import type {
  DatasourceDraftPublished,
  ExtractOptions,
} from './types2';

const fetchMock = vi.fn();

function jsonResponse(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status >= 200 && status < 300 ? 'OK' : 'Error',
    json: vi.fn().mockResolvedValue(payload),
  } as unknown as Response;
}

function emptyResponse(): Response {
  return {
    ok: true,
    status: 204,
    statusText: 'No Content',
    json: vi.fn().mockRejectedValue(new Error('No response body expected')),
  } as unknown as Response;
}

function requestCall(index: number): [unknown, RequestInit] {
  const call = fetchMock.mock.calls[index];
  if (!call) {
    throw new Error(`Expected fetch call ${index}`);
  }
  return call as [unknown, RequestInit];
}

function jsonBody(index: number): unknown {
  const body = requestCall(index)[1].body;
  if (typeof body !== 'string') {
    throw new Error(`Expected fetch call ${index} to have a JSON body`);
  }
  return JSON.parse(body) as unknown;
}

const draft: DatasourceDraftPublished = {
  id: 17,
  name: 'Sales warehouse',
  projectId: 3,
  revision: 4,
  kind: 'postgres',
  connection: {
    host: 'db.internal',
    port: 5432,
    database: 'sales',
    schema: 'public',
    identity: 'none',
    initialSql: '',
    options: { ssl: true },
    credentials: 'embedded',
    hasCredentials: true,
    user: '',
  },
  table: 'public.orders',
  customSql: '',
  parameters: [{ name: 'region', type: 'string', value: 'West' }],
  mode: 'extract',
  extract: { mode: 'full', key: '' },
  filters: [{ field: 'Region', op: 'in', values: ['West'] }],
};

const datasource: WorkbookDatasource = {
  id: 'ds_sales',
  name: 'Sales warehouse',
};

const options: ExtractOptions = {
  filters: [{ field: 'Region', op: 'in', values: ['West'] }],
  aggregate: {
    enabled: true,
    dimensions: ['Region'],
    measures: { Sales: 'SUM' },
  },
  rowLimit: 500,
  hideUnused: true,
  usedFields: ['Region', 'Sales'],
};

describe('datasource api2', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loads and unwraps a published draft with the standard client headers', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ draft }));

    await expect(fetchPublishedDraft(17)).resolves.toEqual(draft);

    const [url, init] = requestCall(0);
    expect(url).toBe('/api/connect/published/17');
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'include',
      headers: { 'X-ChartLane-Client': 'web' },
    });
  });

  it('publishes revisions and new data sources with the expected bodies', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: 17, revision: 5 }))
      .mockResolvedValueOnce(jsonResponse({ id: '18', revision: 1 }));

    await expect(
      publishRevision(17, draft, 'Keep only the western region'),
    ).resolves.toEqual({ id: '17', revision: 5 });
    await expect(
      publishNew(draft, 4, 'Sales copy', 'Initial publish'),
    ).resolves.toEqual({ id: '18', revision: 1 });

    expect(requestCall(0)[0]).toBe('/api/connect/published/17/revision');
    expect(requestCall(0)[1]).toMatchObject({
      method: 'POST',
      credentials: 'include',
      headers: {
        'X-ChartLane-Client': 'web',
        'Content-Type': 'application/json',
      },
    });
    expect(jsonBody(0)).toEqual({
      draft,
      comment: 'Keep only the western region',
    });

    expect(requestCall(1)[0]).toBe('/api/connect/published');
    expect(jsonBody(1)).toEqual({
      draft,
      projectId: 4,
      name: 'Sales copy',
      comment: 'Initial publish',
    });
  });

  it('creates a model data source and hands back the datasource itself, not the {datasource} wrapper', async () => {
    const created = { id: 'ds_shop', name: 'shop.duckdb', kind: 'duckdb', model: { tables: [], logical: [] } };
    fetchMock.mockResolvedValueOnce(jsonResponse({ datasource: created }, 201));

    const result = await createDatasource({ name: 'shop.duckdb' } as never);

    expect(result).toEqual(created);
    expect(requestCall(0)[0]).toBe('/api/connect/datasources');
  });

  it('runs an extract with filters, aggregation, row limit and used fields', async () => {
    const run = {
      status: 'success',
      rows: 500,
      rowsAdded: 500,
      mode: 'full',
      seconds: 1.25,
      error: null,
    };
    fetchMock.mockResolvedValue(jsonResponse({ run }));

    await expect(
      runExtractWithOptions(datasource, 'full', '', options),
    ).resolves.toEqual(run);

    expect(requestCall(0)[0]).toBe('/api/connect/extract');
    expect(jsonBody(0)).toEqual({
      datasource,
      mode: 'full',
      key: '',
      options,
    });
  });

  it('uploads an extract file as multipart form data and unwraps the run', async () => {
    const file = new File(['Region,Sales\nWest,10\n'], 'orders.csv', {
      type: 'text/csv',
    });
    const run = {
      status: 'success',
      rows: 21,
      rowsAdded: 1,
      mode: 'file_append',
      seconds: 0.2,
      error: null,
    };
    fetchMock.mockResolvedValue(jsonResponse({ run }));

    await expect(
      uploadExtractFile('ds_sales', 'append', file),
    ).resolves.toEqual(run);

    const [url, init] = requestCall(0);
    expect(url).toBe('/api/connect/extract/file');
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'include',
      headers: { 'X-ChartLane-Client': 'web' },
    });
    expect(init.headers).not.toHaveProperty('Content-Type');

    const body = init.body;
    expect(body).toBeInstanceOf(FormData);
    if (!(body instanceof FormData)) {
      throw new Error('Expected multipart form data');
    }
    expect(body.get('datasource_id')).toBe('ds_sales');
    expect(body.get('action')).toBe('append');
    expect(body.get('file')).toBe(file);
  });

  it('gets, saves and deletes viewer credentials without parsing 204 bodies', async () => {
    const password = 'test-only-password';
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ hasCredentials: true }))
      .mockResolvedValueOnce(emptyResponse())
      .mockResolvedValueOnce(emptyResponse());

    await expect(getCredentialsStatus('ds_sales')).resolves.toEqual({
      hasCredentials: true,
    });
    await expect(
      saveCredentials('ds_sales', 'viewer', password),
    ).resolves.toBeUndefined();
    await expect(deleteCredentials('ds_sales')).resolves.toBeUndefined();

    expect(requestCall(0)[0]).toBe('/api/connect/credentials/ds_sales');
    expect(requestCall(0)[1]).toMatchObject({ method: 'GET' });

    expect(requestCall(1)[0]).toBe('/api/connect/credentials/ds_sales');
    expect(requestCall(1)[1]).toMatchObject({
      method: 'PUT',
      credentials: 'include',
      headers: {
        'X-ChartLane-Client': 'web',
        'Content-Type': 'application/json',
      },
    });
    const saved = jsonBody(1) as { user?: unknown; password?: unknown };
    expect(saved.user).toBe('viewer');
    expect(saved.password === password).toBe(true);

    expect(requestCall(2)[0]).toBe('/api/connect/credentials/ds_sales');
    expect(requestCall(2)[1]).toMatchObject({
      method: 'DELETE',
      credentials: 'include',
      headers: { 'X-ChartLane-Client': 'web' },
    });
  });

  it('uses string and structured server error details', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ detail: 'Write access is required' }, 403),
    );
    await expect(fetchPublishedDraft(17)).rejects.toThrow(
      'Write access is required',
    );

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ detail: { reason: 'Invalid row limit' } }, 400),
    );
    await expect(
      runExtractWithOptions(datasource, 'full', '', { rowLimit: 0 }),
    ).rejects.toThrow('{"reason":"Invalid row limit"}');
  });
});

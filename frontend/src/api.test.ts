// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  clearRunQueryCache,
  connectDatasource,
  getFields,
  getWorkbook,
  health,
  listDatasources,
  listFunctions,
  listWorkbooks,
  runQuery,
  runQueryCached,
  saveWorkbook,
  serverWorkbookId,
  setCredentialsPrompter,
  uploadDatasource,
  validateCalc,
} from './api';
import type {
  ConnectDatasourceRequest,
  RunQueryRequest,
} from './api';
import { emptySheet, emptyWorkbook } from './types';
import type {
  CalcValidation,
  Datasource,
  Field,
  FunctionInfo,
  QueryResult,
} from './types';

const fetchMock = vi.fn();
const windowMock = { location: { search: '' } };

const webAcceptHeaders = {
  Accept: 'application/json',
  'X-ChartLane-Client': 'web',
};

const webJsonHeaders = {
  ...webAcceptHeaders,
  'Content-Type': 'application/json',
};

beforeEach(() => {
  fetchMock.mockReset();
  windowMock.location.search = '';
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('window', windowMock);
  setCredentialsPrompter(null);
  clearRunQueryCache();
});

afterEach(() => {
  setCredentialsPrompter(null);
  vi.unstubAllGlobals();
});

function setLocationSearch(search: string): void {
  windowMock.location.search = search;
}

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status >= 200 && status < 300 ? 'OK' : 'Error',
    json: vi.fn().mockResolvedValue(body),
    text: vi.fn().mockResolvedValue(
      typeof body === 'string' ? body : JSON.stringify(body),
    ),
  } as unknown as Response;
}

const queryResult: QueryResult = {
  columns: [],
  rows: [],
  measureNames: [],
  totals: { grand: [], sub: [] },
  sql: 'SELECT 1',
  ms: 1,
  warnings: [],
};

function makeQueryRequest(datasource = 'ds'): RunQueryRequest {
  const workbook = emptyWorkbook('test');
  return {
    workbook: {
      datasources: workbook.datasources,
      calcs: workbook.calcs,
      parameters: workbook.parameters,
    },
    sheet: emptySheet(datasource),
    parameterValues: {},
    selection: {},
  };
}

function call(index: number): [string, RequestInit] {
  return fetchMock.mock.calls[index] as [string, RequestInit];
}

describe('API endpoints', () => {
  it('gets health and datasources with relative GET URLs', async () => {
    const datasources: Datasource[] = [
      { id: 'ds', name: 'Sales', kind: 'extract', rows: 12 },
    ];
    fetchMock
      .mockResolvedValueOnce(response({ ok: true }))
      .mockResolvedValueOnce(response(datasources));

    await expect(health()).resolves.toEqual({ ok: true });
    await expect(listDatasources()).resolves.toEqual(datasources);

    expect(call(0)).toEqual([
      '/api/health',
      {
        method: 'GET',
        credentials: 'include',
        headers: webAcceptHeaders,
      },
    ]);
    expect(call(1)).toEqual([
      '/api/datasources',
      {
        method: 'GET',
        credentials: 'include',
        headers: webAcceptHeaders,
      },
    ]);
  });

  it('uploads multipart files, connects datasources, and gets fields', async () => {
    const datasource: Datasource = {
      id: 'ds/1',
      name: 'Sales',
      kind: 'extract',
      rows: 2,
    };
    const fields: Field[] = [
      { name: 'Region', type: 'string', role: 'dimension', geo: null },
    ];
    fetchMock
      .mockResolvedValueOnce(response(datasource))
      .mockResolvedValueOnce(response(datasource))
      .mockResolvedValueOnce(response(fields));

    const file = new File(['Region\nEast\n'], 'sales.csv', {
      type: 'text/csv',
    });
    await expect(uploadDatasource(file)).resolves.toEqual(datasource);

    const [uploadUrl, uploadInit] = call(0);
    expect(uploadUrl).toBe('/api/datasources/upload');
    expect(uploadInit.method).toBe('POST');
    expect(uploadInit.credentials).toBe('include');
    expect(uploadInit.body).toBeInstanceOf(FormData);
    expect((uploadInit.body as FormData).get('file')).toBe(file);
    expect(uploadInit.headers).toEqual(webAcceptHeaders);

    const connectBody: ConnectDatasourceRequest = {
      kind: 'duckdb',
      url: '/tmp/sales.duckdb',
      table: 'sales',
      mode: 'extract',
    };
    await expect(connectDatasource(connectBody)).resolves.toEqual(datasource);

    const [connectUrl, connectInit] = call(1);
    expect(connectUrl).toBe('/api/datasources/connect');
    expect(connectInit.method).toBe('POST');
    expect(connectInit.credentials).toBe('include');
    expect(connectInit.headers).toEqual(webJsonHeaders);
    expect(JSON.parse(connectInit.body as string)).toEqual(connectBody);

    await expect(getFields('ds/1')).resolves.toEqual(fields);
    expect(call(2)).toEqual([
      '/api/datasources/ds%2F1/fields',
      {
        method: 'GET',
        credentials: 'include',
        headers: webAcceptHeaders,
      },
    ]);
  });

  it('posts query and calculation bodies and lists functions', async () => {
    const validation: CalcValidation = {
      ok: false,
      type: null,
      role: null,
      isAggregate: false,
      error: { message: 'Unknown field', pos: 4 },
    };
    const functions: FunctionInfo[] = [
      {
        name: 'SUM',
        category: 'Aggregate',
        syntax: 'SUM(expression)',
        description: 'Returns the sum.',
      },
    ];
    fetchMock
      .mockResolvedValueOnce(response(queryResult))
      .mockResolvedValueOnce(response(validation))
      .mockResolvedValueOnce(response(functions));

    const queryRequest = makeQueryRequest();
    await expect(runQuery(queryRequest)).resolves.toEqual(queryResult);

    const [queryUrl, queryInit] = call(0);
    expect(queryUrl).toBe('/api/query');
    expect(queryInit.method).toBe('POST');
    expect(queryInit.credentials).toBe('include');
    expect(queryInit.headers).toEqual(webJsonHeaders);
    expect(JSON.parse(queryInit.body as string)).toEqual(queryRequest);

    const calcRequest = {
      datasource: 'ds',
      formula: 'SUM([Sales])',
      calcs: [],
      parameters: [],
    };
    await expect(validateCalc(calcRequest)).resolves.toEqual(validation);

    const [calcUrl, calcInit] = call(1);
    expect(calcUrl).toBe('/api/calc/validate');
    expect(calcInit.method).toBe('POST');
    expect(calcInit.credentials).toBe('include');
    expect(calcInit.headers).toEqual(webJsonHeaders);
    expect(JSON.parse(calcInit.body as string)).toEqual(calcRequest);

    await expect(listFunctions()).resolves.toEqual(functions);
    expect(call(2)).toEqual([
      '/api/functions',
      {
        method: 'GET',
        credentials: 'include',
        headers: webAcceptHeaders,
      },
    ]);
  });

  it('lists, loads, and saves workbooks with encoded names', async () => {
    const workbook = emptyWorkbook('demo');
    fetchMock
      .mockResolvedValueOnce(response(['demo']))
      .mockResolvedValueOnce(response(workbook))
      .mockResolvedValueOnce(response(workbook));

    await expect(listWorkbooks()).resolves.toEqual(['demo']);
    expect(call(0)).toEqual([
      '/api/workbooks',
      {
        method: 'GET',
        credentials: 'include',
        headers: webAcceptHeaders,
      },
    ]);

    await expect(getWorkbook('my book/sales')).resolves.toEqual(workbook);
    expect(call(1)).toEqual([
      '/api/workbooks/my%20book%2Fsales',
      {
        method: 'GET',
        credentials: 'include',
        headers: webAcceptHeaders,
      },
    ]);

    await expect(saveWorkbook('my book/sales', workbook)).resolves.toEqual(
      workbook,
    );
    const [saveUrl, saveInit] = call(2);
    expect(saveUrl).toBe('/api/workbooks/my%20book%2Fsales');
    expect(saveInit.method).toBe('PUT');
    expect(saveInit.credentials).toBe('include');
    expect(saveInit.headers).toEqual(webJsonHeaders);
    expect(JSON.parse(saveInit.body as string)).toEqual(workbook);
  });

  it('throws ApiError with server messages for JSON and text errors', async () => {
    fetchMock.mockResolvedValueOnce(
      response({ detail: 'Workbook not found' }, 404),
    );

    let caught: unknown;
    try {
      await getWorkbook('missing');
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).status).toBe(404);
    expect((caught as ApiError).message).toBe('Workbook not found');

    fetchMock.mockResolvedValueOnce(response('Service unavailable', 503));
    await expect(health()).rejects.toMatchObject({
      status: 503,
      message: 'Service unavailable',
    });
  });

  it('formats datasource unreachable errors with administrator technical details', async () => {
    const message =
      'Cannot reach the data source. Ask an administrator to check the connection.';
    const detail = {
      code: 'datasource_unreachable',
      datasource: 'WH',
      message,
    };

    fetchMock
      .mockResolvedValueOnce(response({ detail }, 503))
      .mockResolvedValueOnce(
        response(
          {
            detail: {
              ...detail,
              technical: 'connection refused',
            },
          },
          503,
        ),
      )
      .mockResolvedValueOnce(
        response(
          {
            ...detail,
            datasource: 'Direct',
            technical: 'connection timed out',
          },
          503,
        ),
      );

    await expect(health()).rejects.toMatchObject({
      status: 503,
      message: `WH: ${message}`,
    });
    await expect(health()).rejects.toMatchObject({
      status: 503,
      message: `WH: ${message} (connection refused)`,
    });
    await expect(health()).rejects.toMatchObject({
      status: 503,
      message: `Direct: ${message} (connection timed out)`,
    });
  });
});

describe('server workbook mode', () => {
  it('reads numeric server workbook ids from the location search', () => {
    setLocationSearch('?server=42');
    expect(serverWorkbookId()).toBe(42);

    setLocationSearch('?foo=bar&server=00017');
    expect(serverWorkbookId()).toBe(17);

    setLocationSearch('?server=0');
    expect(serverWorkbookId()).toBe(0);
  });

  it('returns null for missing or non-numeric server workbook ids', () => {
    const invalidSearches = [
      '',
      '?foo=bar',
      '?server=',
      '?server=abc',
      '?server=12abc',
      '?server=-1',
      '?server=1.5',
    ];

    for (const search of invalidSearches) {
      setLocationSearch(search);
      expect(serverWorkbookId()).toBeNull();
    }
  });

  it('adds workbookId to query bodies and preserves an explicit id', async () => {
    setLocationSearch('?server=41');
    fetchMock
      .mockResolvedValueOnce(response(queryResult))
      .mockResolvedValueOnce(response(queryResult));

    const automaticRequest = makeQueryRequest('automatic');
    await expect(runQuery(automaticRequest)).resolves.toEqual(queryResult);

    const [automaticUrl, automaticInit] = call(0);
    expect(automaticUrl).toBe('/api/query');
    expect(automaticInit.method).toBe('POST');
    expect(automaticInit.credentials).toBe('include');
    expect(automaticInit.headers).toEqual(webJsonHeaders);
    expect(JSON.parse(automaticInit.body as string)).toEqual({
      ...automaticRequest,
      workbookId: 41,
    });
    expect(automaticRequest).not.toHaveProperty('workbookId');

    const explicitRequest: RunQueryRequest = {
      ...makeQueryRequest('explicit'),
      workbookId: 7,
    };
    await expect(runQuery(explicitRequest)).resolves.toEqual(queryResult);

    const [explicitUrl, explicitInit] = call(1);
    expect(explicitUrl).toBe('/api/query');
    expect(explicitInit.method).toBe('POST');
    expect(explicitInit.credentials).toBe('include');
    expect(explicitInit.headers).toEqual(webJsonHeaders);
    expect(JSON.parse(explicitInit.body as string)).toEqual(explicitRequest);
  });

  it('gets and saves server workbook content instead of named workbooks', async () => {
    setLocationSearch('?server=19');
    const workbook = emptyWorkbook('server workbook');
    fetchMock
      .mockResolvedValueOnce(response(workbook))
      .mockResolvedValueOnce(response({ id: 19, name: 'ignored-local-name', projectId: 3 }))   // detail looked up by Save (same name: plain save)
      .mockResolvedValueOnce(response({ ok: true }));

    await expect(getWorkbook('ignored-local-name')).resolves.toEqual(workbook);
    expect(call(0)).toEqual([
      '/api/server/workbooks/19/content',
      {
        method: 'GET',
        credentials: 'include',
        headers: webAcceptHeaders,
      },
    ]);

    await expect(
      saveWorkbook('ignored-local-name', workbook),
    ).resolves.toBe(workbook);

    const [saveUrl, saveInit] = call(2);
    expect(saveUrl).toBe('/api/server/workbooks/19/content');
    expect(saveInit.method).toBe('PUT');
    expect(saveInit.credentials).toBe('include');
    expect(saveInit.headers).toEqual(webJsonHeaders);
    expect(JSON.parse(saveInit.body as string)).toEqual({
      content: workbook,
      comment: 'Saved from the editor',
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('runQuery credentials prompting', () => {
  it('prompts for credentials, saves them, and retries the query', async () => {
    const prompt = vi.fn().mockResolvedValue({
      user: 'viewer',
      password: 'secret',
    });
    setCredentialsPrompter(prompt);

    fetchMock
      .mockResolvedValueOnce(
        response(
          { detail: 'credentials_required: warehouse/sales' },
          403,
        ),
      )
      .mockResolvedValueOnce(response(null, 204))
      .mockResolvedValueOnce(response(queryResult));

    const queryRequest = makeQueryRequest();
    await expect(runQuery(queryRequest)).resolves.toBe(queryResult);

    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenCalledWith('warehouse/sales');
    expect(fetchMock).toHaveBeenCalledTimes(3);

    expect(call(1)).toEqual([
      '/api/connect/credentials/warehouse%2Fsales',
      {
        method: 'PUT',
        credentials: 'include',
        headers: {
          'X-ChartLane-Client': 'web',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ user: 'viewer', password: 'secret' }),
      },
    ]);

    // The retry is a new request with the same URL, headers, and query body.
    expect(call(2)).toEqual(call(0));
  });

  it('rethrows the original error when the prompt is cancelled', async () => {
    const prompt = vi.fn().mockResolvedValue(null);
    setCredentialsPrompter(prompt);

    fetchMock.mockResolvedValueOnce(
      response({ detail: 'credentials_required: warehouse' }, 403),
    );

    let caught: unknown;
    try {
      await runQuery(makeQueryRequest());
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    expect(caught).toMatchObject({
      status: 403,
      message: 'credentials_required: warehouse',
    });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenCalledWith('warehouse');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns the plain ApiError when no prompter is registered', async () => {
    setCredentialsPrompter(null);
    fetchMock.mockResolvedValueOnce(
      response({ detail: 'credentials_required: warehouse' }, 403),
    );

    await expect(runQuery(makeQueryRequest())).rejects.toMatchObject({
      name: 'ApiError',
      status: 403,
      message: 'credentials_required: warehouse',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('runQueryCached', () => {
  it('deduplicates in-flight requests and memoises equal JSON requests', async () => {
    let resolveFetch!: (value: Response) => void;
    const pendingResponse = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
    fetchMock.mockReturnValueOnce(pendingResponse);

    const first = runQueryCached(makeQueryRequest('shared'));
    const second = runQueryCached(makeQueryRequest('shared'));

    expect(second).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFetch(response(queryResult));
    await expect(first).resolves.toBe(queryResult);

    await expect(
      runQueryCached(makeQueryRequest('shared')),
    ).resolves.toBe(queryResult);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not cache failures and permits a retry', async () => {
    const request = makeQueryRequest('retry');
    fetchMock
      .mockResolvedValueOnce(response({ message: 'Query failed' }, 400))
      .mockResolvedValueOnce(response(queryResult));

    await expect(runQueryCached(request)).rejects.toMatchObject({
      status: 400,
      message: 'Query failed',
    });
    await expect(runQueryCached(request)).resolves.toBe(queryResult);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps 50 results and evicts the least recently used entry', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(response(queryResult)),
    );

    for (let index = 0; index < 50; index += 1) {
      await runQueryCached(makeQueryRequest(`lru-${index}`));
    }
    expect(fetchMock).toHaveBeenCalledTimes(50);

    // Refresh entry 0, making entry 1 the least recently used entry.
    await runQueryCached(makeQueryRequest('lru-0'));
    expect(fetchMock).toHaveBeenCalledTimes(50);

    await runQueryCached(makeQueryRequest('lru-50'));
    expect(fetchMock).toHaveBeenCalledTimes(51);

    // Entry 0 survived; entry 1 was evicted and must be fetched again.
    await runQueryCached(makeQueryRequest('lru-0'));
    expect(fetchMock).toHaveBeenCalledTimes(51);

    await runQueryCached(makeQueryRequest('lru-1'));
    expect(fetchMock).toHaveBeenCalledTimes(52);

    await runQueryCached(makeQueryRequest('lru-50'));
    expect(fetchMock).toHaveBeenCalledTimes(52);
  });
});

describe('saving a new workbook on a server', () => {
  it('retries with the Default project when projectId is required', async () => {
    const workbook = { name: 'W' } as never;
    fetchMock
      .mockResolvedValueOnce(response({ detail: 'projectId is required to save a new workbook' }, 422))
      .mockResolvedValueOnce(response([
        { id: 4, name: 'Finance', parentId: null, capabilities: [] },
        { id: 9, name: 'Default', parentId: null, capabilities: [] },
      ]))
      .mockResolvedValueOnce(response(workbook));
    await expect(saveWorkbook('New one', workbook)).resolves.toEqual(workbook);
    expect(fetchMock.mock.calls[1]![0]).toBe('/api/server/projects');
    expect(fetchMock.mock.calls[2]![0]).toBe('/api/workbooks/New%20one?projectId=9');
    const { takeSavedLocation } = await import('./api');
    expect(takeSavedLocation()).toBe('Default');
    expect(takeSavedLocation()).toBeNull();
  });
});

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { afterEach, expect, it, vi } from 'vitest';
import { serverWorkbookId } from './api';
import {
  fetchFilterValues,
  fetchWorkbookFields,
  memberStrings,
} from './authoringApi';
import { emptySheet, emptyWorkbook } from './types';
import type { Field, Pill } from './types';

vi.mock('./api', () => ({
  serverWorkbookId: vi.fn(() => null),
}));

const workbook = emptyWorkbook('Test');
const sheet = emptySheet('ds');
const pill: Pill = { field: 'Region', agg: 'NONE', discrete: true };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(serverWorkbookId).mockReturnValue(null);
});

it('posts filter value requests and returns the response', async () => {
  const payload = {
    values: ['East', 2, false],
    hasNull: true,
    truncated: false,
  };
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: vi.fn().mockResolvedValue(payload),
  });
  vi.stubGlobal('fetch', fetchMock);

  await expect(fetchFilterValues(workbook, sheet, pill)).resolves.toEqual(payload);
  expect(fetchMock).toHaveBeenCalledWith('/api/filter-values', {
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
      mode: 'database',
      limit: 1000,
    }),
  });
});

it('sends a non-null server workbook id as workbookId', async () => {
  vi.mocked(serverWorkbookId).mockReturnValue(42);
  const payload = {
    values: ['East'],
    hasNull: false,
    truncated: false,
  };
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: vi.fn().mockResolvedValue(payload),
  });
  vi.stubGlobal('fetch', fetchMock);

  await expect(fetchFilterValues(workbook, sheet, pill)).resolves.toEqual(payload);
  expect(fetchMock).toHaveBeenCalledWith('/api/filter-values', {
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
      mode: 'database',
      limit: 1000,
      workbookId: 42,
    }),
  });
});

it('throws the detail returned by the server', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: false,
      status: 422,
      statusText: 'Unprocessable Entity',
      json: vi.fn().mockResolvedValue({ detail: 'Invalid pill' }),
    }),
  );

  await expect(
    fetchFilterValues(workbook, sheet, pill, 'relevant', 25),
  ).rejects.toThrow('Invalid pill');
});

it('posts workbook field requests and returns the response', async () => {
  const payload: Field[] = [
    { name: 'Region', type: 'string', role: 'dimension' },
    { name: 'Sales', type: 'real', role: 'measure', geo: null },
  ];
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: vi.fn().mockResolvedValue(payload),
  });
  vi.stubGlobal('fetch', fetchMock);

  await expect(fetchWorkbookFields(workbook, 'ds')).resolves.toEqual(payload);
  expect(fetchMock).toHaveBeenCalledWith('/api/workbook-fields', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-ChartLane-Client': 'web',
    },
    credentials: 'include',
    body: JSON.stringify({
      workbook,
      datasource: 'ds',
    }),
  });
});

it('throws the unchanged detail for a missing workbook-fields data source', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      statusText: 'Not Found',
      json: vi.fn().mockResolvedValue({
        detail: 'Data source not found: missing-ds',
      }),
    }),
  );

  await expect(fetchWorkbookFields(workbook, 'missing-ds')).rejects.toThrow(
    'Data source not found: missing-ds',
  );
});

it('stringifies members and appends Null when requested', () => {
  expect(memberStrings(['East', 2, false], true)).toEqual([
    'East',
    '2',
    'false',
    'Null',
  ]);
  expect(memberStrings([], false)).toEqual([]);
});

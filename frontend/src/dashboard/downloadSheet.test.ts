// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runQueryCached } from '../api';
import { useStore } from '../store';
import type { Filter, QueryResult } from '../types';
import { downloadCsv, resultToCsv } from './csv';
import { downloadSheetCsv } from './downloadSheet';

vi.mock('../api', () => ({
  runQueryCached: vi.fn(),
}));

vi.mock('./csv', () => ({
  downloadCsv: vi.fn(),
  resultToCsv: vi.fn(),
}));

type StoreState = ReturnType<typeof useStore.getState>;
type Workbook = StoreState['workbook'];
type TestSheet = Record<string, unknown> & { filters: Filter[] };

const runQueryCachedMock = vi.mocked(runQueryCached);
const resultToCsvMock = vi.mocked(resultToCsv);
const downloadCsvMock = vi.mocked(downloadCsv);

const originalWorkbook = useStore.getState().workbook;
const originalParameterValues = useStore.getState().parameterValues;

describe('downloadSheetCsv', () => {
  let workbook: Workbook;
  let sheet: TestSheet;
  let sheetFilter: Filter;
  let parameterValues: StoreState['parameterValues'];

  beforeEach(() => {
    vi.clearAllMocks();

    sheetFilter = {
      field: 'Region',
      op: 'eq',
      values: ['East'],
    } as unknown as Filter;

    sheet = {
      rows: [],
      columns: [],
      measureValues: [],
      filters: [sheetFilter],
      marks: {
        color: null,
        size: null,
        shape: null,
        angle: null,
        label: [],
        detail: [],
        tooltip: [],
      },
    };

    workbook = {
      datasources: [{ name: 'Orders' }],
      calcs: [{ name: 'Profit Ratio' }],
      parameters: [{ name: 'Top N' }],
      sheets: { Sales: sheet },
    } as unknown as Workbook;

    parameterValues = {
      'Top N': 5,
    } as unknown as StoreState['parameterValues'];

    useStore.setState({ workbook, parameterValues });
  });

  afterEach(() => {
    useStore.setState({
      workbook: originalWorkbook,
      parameterValues: originalParameterValues,
    });
  });

  it('builds the query from the store, appends filters, and downloads the CSV', async () => {
    const extraFilter = {
      field: 'Category',
      op: 'eq',
      values: ['Office Supplies'],
    } as unknown as Filter;
    const result = {
      columns: [{ name: 'Region', type: 'string' }],
      rows: [['East']],
    } as unknown as QueryResult;
    const csv = 'Region\r\nEast\r\n';

    runQueryCachedMock.mockResolvedValue(result);
    resultToCsvMock.mockReturnValue(csv);

    await downloadSheetCsv('Sales', [extraFilter]);

    expect(runQueryCachedMock).toHaveBeenCalledTimes(1);
    expect(runQueryCachedMock).toHaveBeenCalledWith({
      workbook: {
        datasources: workbook.datasources,
        calcs: workbook.calcs,
        parameters: workbook.parameters,
      },
      sheet: {
        ...sheet,
        filters: [sheetFilter, extraFilter],
      },
      parameterValues,
    });
    expect(resultToCsvMock).toHaveBeenCalledWith(result);
    expect(downloadCsvMock).toHaveBeenCalledWith('Sales.csv', csv);
    expect(sheet.filters).toEqual([sheetFilter]);
  });

  it('uses no additional filters by default', async () => {
    const result = {
      columns: [],
      rows: [],
    } as unknown as QueryResult;

    runQueryCachedMock.mockResolvedValue(result);
    resultToCsvMock.mockReturnValue('csv');

    await downloadSheetCsv('Sales');

    const request = runQueryCachedMock.mock.calls[0][0];
    expect(request.sheet.filters).toEqual([sheetFilter]);
    expect(request.parameterValues).toBe(parameterValues);
    expect(downloadCsvMock).toHaveBeenCalledWith('Sales.csv', 'csv');
  });

  it('rejects without querying or downloading when the sheet is missing', async () => {
    await expect(downloadSheetCsv('Missing')).rejects.toThrow(
      'Sheet not found: Missing',
    );

    expect(runQueryCachedMock).not.toHaveBeenCalled();
    expect(resultToCsvMock).not.toHaveBeenCalled();
    expect(downloadCsvMock).not.toHaveBeenCalled();
  });
});

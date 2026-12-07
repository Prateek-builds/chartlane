// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runQueryCached } from './api';
import { useStore } from './store';
import { emptySheet, emptyWorkbook } from './types';
import type {
  Filter,
  Pill,
  QueryResult,
  SheetSpec,
  Workbook,
} from './types';
import { useSheetQuery } from './useSheetQuery';

vi.mock('./api', () => ({ runQueryCached: vi.fn() }));

const queryMock = vi.mocked(runQueryCached);
const initialStoreState = useStore.getState();

function pill(field: string): Pill {
  return {
    field,
    agg: 'NONE',
    discrete: true,
    date: null,
    tableCalc: null,
    alias: null,
  };
}

function sheetWithRow(field = 'Category'): SheetSpec {
  return { ...emptySheet('ds'), rows: [pill(field)] };
}

function categoricalFilter(field: string): Filter {
  return {
    field: pill(field),
    kind: 'categorical',
    context: false,
    values: ['A'],
    exclude: false,
    show: true,
  };
}

function queryResult(sql: string): QueryResult {
  return {
    columns: [],
    rows: [],
    measureNames: [],
    totals: { grand: [], sub: [] },
    sql,
    ms: 1,
    warnings: [],
  };
}

function installWorkbook(sheet: SheetSpec): Workbook {
  const workbook = emptyWorkbook('Test');
  workbook.datasources = [{ id: 'ds', name: 'Data' }];
  workbook.parameters = [{ name: 'p', type: 'integer', value: 1 }];
  workbook.sheets['Sheet 1'] = sheet;
  workbook.order = ['Sheet 1'];
  useStore.setState({
    workbook,
    activeTab: 'Sheet 1',
    parameterValues: { p: 7 },
  });
  return workbook;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('useSheetQuery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    queryMock.mockReset();
    installWorkbook(sheetWithRow());
  });

  afterEach(() => {
    useStore.setState(initialStoreState);
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('debounces and sends the workbook subset, merged filters, and parameters', async () => {
    const sheet = sheetWithRow();
    const baseFilter = categoricalFilter('Category');
    sheet.filters = [baseFilter];
    const workbook = installWorkbook(sheet);
    const extraFilter = categoricalFilter('Region');
    queryMock.mockResolvedValue(queryResult('ok'));

    const { result } = renderHook(() =>
      useSheetQuery('Sheet 1', {
        filters: [extraFilter],
        selection: { region: 'West' },
      }),
    );

    expect(queryMock).not.toHaveBeenCalled();
    await advance(149);
    expect(queryMock).not.toHaveBeenCalled();
    await advance(1);

    expect(queryMock).toHaveBeenCalledTimes(1);
    const body = queryMock.mock.calls[0][0];
    expect(body.workbook).toEqual({
      datasources: workbook.datasources,
      calcs: workbook.calcs,
      parameters: workbook.parameters,
    });
    expect(body.sheet.filters).toEqual([baseFilter, extraFilter]);
    expect(body.sheet).not.toBe(sheet);
    expect(sheet.filters).toEqual([baseFilter]);
    expect(body.parameterValues).toEqual({ p: 7 });
    expect(body.selection).toEqual({ region: 'West' });
    expect(result.current.result?.sql).toBe('ok');
    expect(result.current.loading).toBe(false);
  });

  it('skips sheets without rows, columns, or mark fields', async () => {
    installWorkbook(emptySheet('ds'));
    const { result } = renderHook(() => useSheetQuery());

    await advance(200);

    expect(queryMock).not.toHaveBeenCalled();
    expect(result.current.result).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('ignores a response from a superseded request', async () => {
    const first = deferred<QueryResult>();
    const second = deferred<QueryResult>();
    queryMock
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);

    const { result } = renderHook(() => useSheetQuery('Sheet 1'));
    await advance(150);

    const workbook = useStore.getState().workbook;
    const nextWorkbook: Workbook = {
      ...workbook,
      sheets: {
        ...workbook.sheets,
        'Sheet 1': sheetWithRow('Region'),
      },
    };
    act(() => {
      useStore.setState({ workbook: nextWorkbook });
    });
    await advance(150);
    expect(queryMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      second.resolve(queryResult('new'));
      await Promise.resolve();
    });
    expect(result.current.result?.sql).toBe('new');

    await act(async () => {
      first.resolve(queryResult('old'));
      await Promise.resolve();
    });
    expect(result.current.result?.sql).toBe('new');
  });

  it('reports errors and reloads after a failure', async () => {
    queryMock.mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(() => useSheetQuery('Sheet 1'));

    await advance(150);
    expect(result.current.error).toBe('boom');
    expect(result.current.loading).toBe(false);
    expect(result.current.result).toBeNull();

    queryMock.mockResolvedValueOnce(queryResult('reloaded'));
    act(() => {
      result.current.reload();
    });
    expect(queryMock).toHaveBeenCalledTimes(1);

    await advance(150);
    expect(queryMock).toHaveBeenCalledTimes(2);
    expect(result.current.error).toBeNull();
    expect(result.current.result?.sql).toBe('reloaded');
  });

  it('keeps drawing the data when the engine rejects the forecast, and reports why', async () => {
    const sheet = sheetWithRow();
    sheet.forecast = { length: 'auto' } as never;
    installWorkbook(sheet);
    const { useUi } = await import('./uiStore');
    queryMock
      .mockRejectedValueOnce(new Error('Forecast needs a continuous date axis with a supported date part'))
      .mockResolvedValueOnce(queryResult('plain'));

    const { result } = renderHook(() => useSheetQuery('Sheet 1'));
    await advance(300);

    expect(result.current.error).toBeNull();
    expect(result.current.result?.sql).toBe('plain');
    expect(queryMock.mock.calls[1]![0].sheet.forecast).toBeNull();
    expect(useUi.getState().forecastError).toContain('Forecast needs a continuous date axis');
  });
});

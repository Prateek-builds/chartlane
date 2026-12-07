// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { runQueryCached } from '../api';
import type { RunQueryRequest } from '../api';
import { useStore } from '../store';
import type { Filter } from '../types';
import { downloadCsv, resultToCsv } from './csv';
import { downloadBlob, resultToSpreadsheetXml } from './crosstab';

export async function downloadSheetData(
  sheetName: string,
  format: 'data' | 'crosstab',
  extraFilters: Filter[] = [],
): Promise<void> {
  const { workbook, parameterValues } = useStore.getState();
  const name = sheetName;
  const sheet = workbook.sheets[name];

  if (!sheet) {
    throw new Error(`Sheet not found: ${name}`);
  }

  const body: RunQueryRequest = {
    workbook: {
      datasources: workbook.datasources,
      calcs: workbook.calcs,
      parameters: workbook.parameters,
    },
    sheet: {
      ...sheet,
      filters: [...sheet.filters, ...extraFilters],
    },
    parameterValues:
      parameterValues as RunQueryRequest['parameterValues'],
  };

  const result = await runQueryCached(body);
  if (format === 'crosstab') {
    downloadBlob(`${sheetName}.xls`, resultToSpreadsheetXml(result, sheetName), 'application/vnd.ms-excel');
  } else {
    downloadCsv(`${sheetName}.csv`, resultToCsv(result));
  }
}

export function downloadSheetCsv(sheetName: string, extraFilters: Filter[] = []): Promise<void> {
  return downloadSheetData(sheetName, 'data', extraFilters);
}

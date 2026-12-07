// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueryColumn, QueryResult } from '../types';
import { downloadCsv, resultToCsv } from './csv';

function makeColumn(name: string, displayName?: string): QueryColumn {
  const column: QueryColumn & { displayName?: string } = {
    key: name,
    name,
    field: name,
    shelf: 'rows',
    type: 'string',
    role: 'dimension',
    discrete: true,
    agg: 'NONE',
  };

  if (displayName !== undefined) {
    column.displayName = displayName;
  }
  return column;
}

function makeResult(columns: QueryColumn[], rows: unknown[][]): QueryResult {
  return {
    columns,
    rows: rows as QueryResult['rows'],
    measureNames: [],
    totals: { grand: [], sub: [] },
    sql: '',
    ms: 0,
    warnings: [],
  };
}

function mockObjectUrls() {
  const createObjectURL = vi.fn().mockReturnValue('blob:csv-export');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
  return { createObjectURL, revokeObjectURL };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('resultToCsv', () => {
  it('uses display names for headers and falls back to column names', () => {
    const result = makeResult(
      [
        makeColumn('internal_name', 'Friendly, "name"'),
        makeColumn('fallback'),
      ],
      [['x', 'y']],
    );

    expect(resultToCsv(result)).toBe(
      '"Friendly, ""name""",fallback\r\nx,y\r\n',
    );
  });

  it('applies RFC 4180 quoting to commas, quotes, CR, and LF', () => {
    const result = makeResult(
      [
        makeColumn('comma'),
        makeColumn('quote'),
        makeColumn('lf'),
        makeColumn('cr'),
        makeColumn('plain'),
      ],
      [['a,b', 'say "hello"', 'first\nsecond', 'first\rsecond', 'text']],
    );

    expect(resultToCsv(result)).toBe(
      'comma,quote,lf,cr,plain\r\n' +
        '"a,b","say ""hello""","first\nsecond","first\rsecond",text\r\n',
    );
  });

  it('writes null and undefined as empty cells and ends with CRLF', () => {
    const result = makeResult(
      [makeColumn('a'), makeColumn('b'), makeColumn('c'), makeColumn('d')],
      [
        [null, undefined, true, 0],
        ['', false, 12.5, null],
      ],
    );

    const csv = resultToCsv(result);
    expect(csv).toBe('a,b,c,d\r\n,,true,0\r\n,false,12.5,\r\n');
    expect(csv.endsWith('\r\n')).toBe(true);
  });

  it('guards dangerous string prefixes without changing numeric values', () => {
    const result = makeResult(
      [makeColumn('value')],
      [
        ['=1+1'],
        ['+2'],
        ['-3'],
        ['@mention'],
        [-3],
        [17],
        ['ordinary'],
      ],
    );

    expect(resultToCsv(result)).toBe(
      'value\r\n' +
        "'=1+1\r\n" +
        "'+2\r\n" +
        "'-3\r\n" +
        "'@mention\r\n" +
        '-3\r\n' +
        '17\r\n' +
        'ordinary\r\n',
    );
  });
});

describe('downloadCsv', () => {
  it('sanitises invalid filename characters and appends a missing extension', () => {
    mockObjectUrls();
    let clickedDownload = '';

    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
      function (this: HTMLAnchorElement) {
        clickedDownload = this.download;
      },
    );

    downloadCsv('Sales/2024: Q1?', 'a\r\n');

    expect(clickedDownload).toBe('Sales_2024_ Q1_.csv');
  });

  it('downloads a BOM-prefixed blob through a temporary link and revokes the URL', () => {
    const { createObjectURL, revokeObjectURL } = mockObjectUrls();
    let clickedDownload = '';
    let clickedHref = '';
    let attachedAtClick = false;

    const clickSpy = vi.spyOn(
      HTMLAnchorElement.prototype,
      'click',
    ).mockImplementation(function (this: HTMLAnchorElement) {
      clickedDownload = this.download;
      clickedHref = this.href;
      attachedAtClick = document.body.contains(this);
    });

    const csv = 'a,b\r\n1,2\r\n';
    downloadCsv('report.csv', csv);

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('text/csv;charset=utf-8');
    expect(blob.size).toBe(csv.length + 3);

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(clickedDownload).toBe('report.csv');
    expect(clickedHref).toBe('blob:csv-export');
    expect(attachedAtClick).toBe(true);
    expect(document.querySelector('a[download]')).toBeNull();

    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:csv-export');
  });
});

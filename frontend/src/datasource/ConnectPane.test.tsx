// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ConnectPane from './ConnectPane';
import type { ConnectorKind } from './types';

const trino: ConnectorKind = {
  kind: 'trino',
  label: 'Trino',
  defaultPort: 8080,
  fields: ['host', 'port', 'database', 'schema'],
  databaseLabel: 'Catalog',
  identity: ['none', 'impersonate'],
  customSql: true,
  needsCredentials: true,
};

const duckdb: ConnectorKind = {
  kind: 'duckdb',
  label: 'DuckDB',
  defaultPort: 0,
  fields: ['database'],
  databaseLabel: 'Path',
  identity: ['none'],
  customSql: true,
  needsCredentials: false,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ConnectPane', () => {
  it('renders the connection sections and reports the selected server', () => {
    const onServer = vi.fn();
    const onPublished = vi.fn();

    render(
      <ConnectPane
        kinds={[trino, duckdb]}
        onFile={vi.fn()}
        onServer={onServer}
        onPublished={onPublished}
      />,
    );

    expect(
      screen.getByRole('heading', { name: 'To a File' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'To a Server' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Published data sources' }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Trino' }));
    expect(onServer).toHaveBeenCalledTimes(1);
    expect(onServer).toHaveBeenCalledWith(trino);

    fireEvent.click(screen.getByTestId('ds-server-duckdb'));
    expect(onServer).toHaveBeenLastCalledWith(duckdb);
  });

  it('opens the shared hidden input and returns the selected Excel file', () => {
    const onFile = vi.fn();
    render(
      <ConnectPane
        kinds={[]}
        onFile={onFile}
        onServer={vi.fn()}
        onPublished={vi.fn()}
      />,
    );

    const input = screen.getByTestId('ds-file-input') as HTMLInputElement;
    const clickSpy = vi
      .spyOn(input, 'click')
      .mockImplementation(() => undefined);

    fireEvent.click(screen.getByRole('button', { name: 'Excel' }));

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(input.accept).toBe('.xlsx,.xls,.xlsm');

    const workbook = new File(['workbook'], 'sales.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    fireEvent.change(input, { target: { files: [workbook] } });

    expect(onFile).toHaveBeenCalledTimes(1);
    expect(onFile).toHaveBeenCalledWith(workbook);
  });

  it('uses text file filters and can select the same input again', () => {
    const onFile = vi.fn();
    render(
      <ConnectPane
        kinds={[]}
        onFile={onFile}
        onServer={vi.fn()}
        onPublished={vi.fn()}
      />,
    );

    const input = screen.getByTestId('ds-file-input') as HTMLInputElement;
    vi.spyOn(input, 'click').mockImplementation(() => undefined);

    fireEvent.click(screen.getByRole('button', { name: 'Text file' }));
    expect(input.accept).toBe('.csv,.tsv,.txt,.tab');

    const textFile = new File(['region,amount\nWest,10'], 'sales.csv', {
      type: 'text/csv',
    });
    fireEvent.change(input, { target: { files: [textFile] } });
    fireEvent.change(input, { target: { files: [textFile] } });

    expect(onFile).toHaveBeenCalledTimes(2);
    expect(onFile).toHaveBeenNthCalledWith(1, textFile);
    expect(onFile).toHaveBeenNthCalledWith(2, textFile);
  });

  it('opens the published data source picker', () => {
    const onPublished = vi.fn();
    render(
      <ConnectPane
        kinds={[]}
        onFile={vi.fn()}
        onServer={vi.fn()}
        onPublished={onPublished}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Published data sources' }),
    );
    expect(onPublished).toHaveBeenCalledTimes(1);
  });

  it('passes the Data Interpreter choice with an Excel file only', () => {
    const onFile = vi.fn();
    render(<ConnectPane kinds={[]} onFile={onFile} onServer={vi.fn()} onPublished={vi.fn()} />);
    const input = screen.getByTestId('ds-file-input') as HTMLInputElement;
    const file = new File(['x'], 'a.xlsx');
    fireEvent.click(screen.getByTestId('ds-use-interpreter'));
    fireEvent.click(screen.getByTestId('ds-file-text'));
    fireEvent.change(input, { target: { files: [file] } });
    expect(onFile).toHaveBeenLastCalledWith(file);
    fireEvent.click(screen.getByTestId('ds-file-excel'));
    fireEvent.change(input, { target: { files: [file] } });
    expect(onFile).toHaveBeenLastCalledWith(file, { interpreter: true });
  });
});

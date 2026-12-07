// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { uploadExtractFile } from './api2';
import ExtractFileActions from './ExtractFileActions';
import type { ExtractRun } from './types';

vi.mock('./api2', () => ({
  uploadExtractFile: vi.fn(),
}));

const uploadMock = vi.mocked(uploadExtractFile);

const refreshRun: ExtractRun = {
  status: 'success',
  rows: 1200,
  rowsAdded: 1200,
  mode: 'full',
  seconds: 0.42,
};

const appendRun: ExtractRun = {
  status: 'success',
  rows: 1500,
  rowsAdded: 300,
  mode: 'incremental',
  seconds: 0.26,
};

function deferred<T>(): {
  promise: Promise<T>;
  resolve(value: T): void;
} {
  let resolvePromise: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });

  return {
    promise,
    resolve: (value: T) => resolvePromise(value),
  };
}

function selectFile(file: File): void {
  fireEvent.change(screen.getByTestId('extract-file-input'), {
    target: { files: [file] },
  });
}

describe('ExtractFileActions', () => {
  beforeEach(() => {
    uploadMock.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('refreshes from a selected file and shows busy and result states', async () => {
    const pending = deferred<ExtractRun>();
    uploadMock.mockReturnValue(pending.promise);
    render(<ExtractFileActions datasourceId="ds_123" />);

    expect(screen.getByTestId('extract-file-input')).toHaveAttribute(
      'accept',
      '.csv,.tsv,.parquet,.xlsx',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Refresh from file…' }));
    const file = new File(['id\n1\n'], 'rows.csv', { type: 'text/csv' });
    selectFile(file);

    expect(uploadMock).toHaveBeenCalledWith('ds_123', 'refresh', file);
    expect(screen.getByTestId('extract-file-refresh')).toBeDisabled();
    expect(screen.getByTestId('extract-file-append')).toBeDisabled();
    expect(screen.getByTestId('extract-file-busy')).toHaveTextContent(
      'Refreshing from file',
    );

    await act(async () => {
      pending.resolve(refreshRun);
      await pending.promise;
    });

    const result = await screen.findByTestId('extract-file-result');
    expect(result).toHaveTextContent('Refresh from file: success');
    expect(result).toHaveTextContent('1,200 rows');
    expect(result).toHaveTextContent('0.4 s');
    await waitFor(() =>
      expect(screen.getByTestId('extract-file-refresh')).toBeEnabled(),
    );
  });

  it('appends a file and reports total and added rows', async () => {
    uploadMock.mockResolvedValue(appendRun);
    render(<ExtractFileActions datasourceId="ds_123" />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Append data from file…' }),
    );
    const file = new File(['binary'], 'rows.parquet');
    selectFile(file);

    expect(uploadMock).toHaveBeenCalledWith('ds_123', 'append', file);
    const result = await screen.findByTestId('extract-file-result');
    expect(result).toHaveTextContent('Append data from file: success');
    expect(result).toHaveTextContent('1,500 rows total');
    expect(result).toHaveTextContent('300 rows added');
  });

  it('shows an upload error and restores the actions', async () => {
    uploadMock.mockRejectedValue(new Error('The file could not be read'));
    render(<ExtractFileActions datasourceId="ds_123" />);

    fireEvent.click(screen.getByTestId('extract-file-refresh'));
    selectFile(new File(['a,b\n1,2'], 'rows.csv'));

    const error = await screen.findByTestId('extract-file-error');
    expect(error).toHaveAttribute('role', 'alert');
    expect(error).toHaveTextContent('The file could not be read');
    expect(screen.queryByTestId('extract-file-result')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId('extract-file-refresh')).toBeEnabled(),
    );
  });

  it('surfaces a failed run returned by the server', async () => {
    uploadMock.mockResolvedValue({
      status: 'failed',
      rows: 0,
      rowsAdded: 0,
      mode: 'full',
      seconds: 0.1,
      error: 'The file columns do not match the extract',
    });
    render(<ExtractFileActions datasourceId="ds_123" />);

    fireEvent.click(screen.getByTestId('extract-file-append'));
    selectFile(new File(['a,b\n1,2'], 'rows.csv'));

    expect(await screen.findByTestId('extract-file-error')).toHaveTextContent(
      'The file columns do not match the extract',
    );
    expect(screen.queryByTestId('extract-file-result')).not.toBeInTheDocument();
  });

  it('rejects unsupported file types without uploading', async () => {
    render(<ExtractFileActions datasourceId="ds_123" />);

    fireEvent.click(screen.getByTestId('extract-file-refresh'));
    selectFile(new File(['not supported'], 'rows.txt'));

    expect(await screen.findByTestId('extract-file-error')).toHaveTextContent(
      'Choose a .csv, .tsv, .parquet, or .xlsx file.',
    );
    expect(uploadMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('extract-file-refresh')).toBeEnabled();
  });
});

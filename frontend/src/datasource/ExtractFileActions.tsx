// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { uploadExtractFile } from './api2';
import type { ExtractRun } from './types';

export type ExtractFileAction = 'refresh' | 'append';

export interface ExtractFileActionsProps {
  datasourceId: string;
  onComplete?(run: ExtractRun): void;
}

interface ExtractFileResult {
  action: ExtractFileAction;
  run: ExtractRun;
}

const ACCEPT = '.csv,.tsv,.parquet,.xlsx';
const EXTENSIONS = ['.csv', '.tsv', '.parquet', '.xlsx'];

const rowFormatter = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 0,
});

const secondsFormatter = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 1,
});

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  if (typeof error === 'string' && error.trim()) {
    return error;
  }
  return 'The extract file could not be uploaded.';
}

function actionLabel(action: ExtractFileAction): string {
  return action === 'refresh' ? 'Refresh from file' : 'Append data from file';
}

function resultText(result: ExtractFileResult): string {
  const { action, run } = result;
  const rows = rowFormatter.format(run.rows);
  const seconds = secondsFormatter.format(run.seconds);

  if (action === 'append') {
    const added = rowFormatter.format(run.rowsAdded);
    return `${actionLabel(action)}: ${run.status}, ${rows} rows total, ${added} rows added, ${seconds} s.`;
  }

  return `${actionLabel(action)}: ${run.status}, ${rows} rows, ${seconds} s.`;
}

export function ExtractFileActions({
  datasourceId,
  onComplete,
}: ExtractFileActionsProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingAction = useRef<ExtractFileAction | null>(null);
  const [busy, setBusy] = useState<ExtractFileAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExtractFileResult | null>(null);

  function chooseFile(action: ExtractFileAction): void {
    const input = inputRef.current;
    if (!input) {
      return;
    }

    pendingAction.current = action;
    input.value = '';
    input.click();
  }

  async function handleFileChange(
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const action = pendingAction.current;
    const file = event.target.files?.[0];
    pendingAction.current = null;
    event.target.value = '';

    if (!action || !file) {
      return;
    }

    const supported = EXTENSIONS.some((extension) =>
      file.name.toLowerCase().endsWith(extension),
    );
    if (!supported) {
      setResult(null);
      setError('Choose a .csv, .tsv, .parquet, or .xlsx file.');
      return;
    }

    setError(null);
    setResult(null);
    setBusy(action);

    try {
      const run = await uploadExtractFile(datasourceId, action, file);
      onComplete?.(run);

      if (run.status === 'failed') {
        setError(run.error || `${actionLabel(action)} failed.`);
        return;
      }

      setResult({ action, run });
    } catch (uploadError: unknown) {
      setError(errorMessage(uploadError));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div
      className="ds-extract-file-actions"
      data-testid="extract-file-actions"
    >
      <div className="ds-extract-file-actions__buttons">
        <button
          type="button"
          className="ds-extract-file-actions__button"
          disabled={busy !== null}
          aria-busy={busy === 'refresh'}
          onClick={() => chooseFile('refresh')}
          data-testid="extract-file-refresh"
        >
          Refresh from file…
        </button>
        <button
          type="button"
          className="ds-extract-file-actions__button"
          disabled={busy !== null}
          aria-busy={busy === 'append'}
          onClick={() => chooseFile('append')}
          data-testid="extract-file-append"
        >
          Append data from file…
        </button>
      </div>

      <input
        ref={inputRef}
        type="file"
        className="ds-extract-file-actions__input"
        accept={ACCEPT}
        hidden
        tabIndex={-1}
        onChange={(event) => {
          void handleFileChange(event);
        }}
        data-testid="extract-file-input"
      />

      {busy && (
        <p
          className="ds-extract-file-actions__status"
          role="status"
          data-testid="extract-file-busy"
        >
          {busy === 'refresh'
            ? 'Refreshing from file…'
            : 'Appending data from file…'}
        </p>
      )}

      {error && (
        <p
          className="ds-extract-file-actions__error"
          role="alert"
          data-testid="extract-file-error"
        >
          {error}
        </p>
      )}

      {result && !busy && (
        <p
          className="ds-extract-file-actions__result"
          role="status"
          data-testid="extract-file-result"
        >
          {resultText(result)}
        </p>
      )}
    </div>
  );
}

export default ExtractFileActions;

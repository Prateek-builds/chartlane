// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { ConnectorKind } from './types';

const EXCEL_ACCEPT = '.xlsx,.xls,.xlsm';
const TEXT_ACCEPT = '.csv,.tsv,.txt,.tab';

export interface ConnectPaneProps {
  kinds: ConnectorKind[];
  onFile(file: File, options?: { interpreter?: boolean }): void;
  onServer(kind: ConnectorKind): void;
  onPublished(): void;
}

/**
 * Entry point for creating a workbook data source. Server metadata is supplied
 * by the page so this pane does not need to perform any network requests.
 */
export function ConnectPane({
  kinds,
  onFile,
  onServer,
  onPublished,
}: ConnectPaneProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const excelPicked = useRef(false);
  const [interpreter, setInterpreter] = useState(false);

  function openFilePicker(accept: string): void {
    const input = fileInputRef.current;
    if (!input) {
      return;
    }

    // Set accept synchronously so the first picker also uses the right filter.
    input.accept = accept;
    excelPicked.current = accept === EXCEL_ACCEPT;
    input.value = '';
    input.click();
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>): void {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (file) {
      if (excelPicked.current && interpreter) onFile(file, { interpreter: true });
      else onFile(file);
    }

    // Allow selecting the same file again after an upload or validation error.
    input.value = '';
  }

  return (
    <div className="ds-connect-pane" data-testid="ds-connect-pane">
      <input
        ref={fileInputRef}
        id="ds-connect-file-input"
        className="ds-connect-file-input"
        data-testid="ds-file-input"
        type="file"
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={handleFileChange}
      />

      <section
        className="ds-connect-section ds-connect-files"
        aria-labelledby="ds-connect-files-heading"
      >
        <h2
          id="ds-connect-files-heading"
          className="ds-connect-section-title"
        >
          To a File
        </h2>
        <div className="ds-connect-items">
          <button
            type="button"
            className="ds-connect-item ds-connect-file"
            data-testid="ds-file-excel"
            aria-controls="ds-connect-file-input"
            onClick={() => openFilePicker(EXCEL_ACCEPT)}
          >
            Excel
          </button>
          <label className="ds-connect-interpreter" title="Skip title rows and fill merged header cells before the table is read">
            <input
              type="checkbox"
              data-testid="ds-use-interpreter"
              checked={interpreter}
              onChange={(event) => setInterpreter(event.target.checked)}
            />{' '}
            Use Data Interpreter
          </label>
          <button
            type="button"
            className="ds-connect-item ds-connect-file"
            data-testid="ds-file-text"
            aria-controls="ds-connect-file-input"
            onClick={() => openFilePicker(TEXT_ACCEPT)}
          >
            Text file
          </button>
        </div>
      </section>

      <section
        className="ds-connect-section ds-connect-servers"
        aria-labelledby="ds-connect-servers-heading"
      >
        <h2
          id="ds-connect-servers-heading"
          className="ds-connect-section-title"
        >
          To a Server
        </h2>
        <div className="ds-connect-items">
          {kinds.map((kind) => (
            <button
              key={kind.kind}
              type="button"
              className="ds-connect-item ds-connect-server"
              data-testid={`ds-server-${kind.kind}`}
              data-kind={kind.kind}
              onClick={() => onServer(kind)}
            >
              {kind.label}
            </button>
          ))}
          {kinds.length === 0 && (
            <p className="ds-connect-empty">No server connectors available.</p>
          )}
        </div>
      </section>

      <section
        className="ds-connect-section ds-connect-published-section"
        aria-labelledby="ds-connect-published-heading"
      >
        <h2
          id="ds-connect-published-heading"
          className="ds-connect-section-title"
        >
          <button
            type="button"
            className="ds-connect-item ds-connect-published"
            data-testid="ds-published"
            onClick={onPublished}
          >
            Published data sources
          </button>
        </h2>
        <p className="ds-connect-description">
          Browse data sources published on ChartLane Server.
        </p>
      </section>
    </div>
  );
}

export default ConnectPane;

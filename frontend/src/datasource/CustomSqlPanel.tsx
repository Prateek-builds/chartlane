// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useMemo, useRef, useState } from 'react';
import DataGrid from './DataGrid';
import type { PreviewResult } from './types';

export interface CustomSqlPanelProps {
  parameters: { name: string }[];
  initialSql?: string;
  preview(sql: string): Promise<PreviewResult>;
  onOk(sql: string): void;
  onClose(): void;
}

interface CaretRange {
  start: number;
  end: number;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  const message = String(error);
  return message || 'Preview failed';
}

export function CustomSqlPanel({
  parameters,
  initialSql = '',
  preview,
  onOk,
  onClose,
}: CustomSqlPanelProps) {
  const [sql, setSql] = useState(initialSql);
  const [menuOpen, setMenuOpen] = useState(false);
  const [previewResult, setPreviewResult] = useState<PreviewResult | null>(null);
  const [previewError, setPreviewError] = useState<string | undefined>(undefined);
  const [previewing, setPreviewing] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const caretRef = useRef<CaretRange>({
    start: initialSql.length,
    end: initialSql.length,
  });
  const pendingCaretRef = useRef<number | null>(null);
  const previewRequestRef = useRef(0);

  const unknownParameters = useMemo(() => {
    const knownNames = new Set(parameters.map((parameter) => parameter.name));
    const unknown: string[] = [];
    const pattern = /<Parameters\.([^<>]+)>/g;
    let match = pattern.exec(sql);

    while (match !== null) {
      const name = match[1];
      if (name && !knownNames.has(name) && !unknown.includes(name)) {
        unknown.push(name);
      }
      match = pattern.exec(sql);
    }

    return unknown;
  }, [parameters, sql]);

  useEffect(() => {
    const pendingCaret = pendingCaretRef.current;
    if (pendingCaret === null) {
      return;
    }

    pendingCaretRef.current = null;
    const textarea = textareaRef.current;
    if (textarea) {
      textarea.focus();
      textarea.setSelectionRange(pendingCaret, pendingCaret);
      caretRef.current = { start: pendingCaret, end: pendingCaret };
    }
  }, [sql]);

  function updateSql(nextSql: string): void {
    previewRequestRef.current += 1;
    setSql(nextSql);
    setPreviewResult(null);
    setPreviewError(undefined);
    setPreviewing(false);
  }

  function rememberCaret(textarea: HTMLTextAreaElement): void {
    caretRef.current = {
      start: textarea.selectionStart,
      end: textarea.selectionEnd,
    };
  }

  function insertParameter(name: string): void {
    const token = `<Parameters.${name}>`;
    const { start, end } = caretRef.current;
    const nextSql = `${sql.slice(0, start)}${token}${sql.slice(end)}`;
    const nextCaret = start + token.length;

    caretRef.current = { start: nextCaret, end: nextCaret };
    pendingCaretRef.current = nextCaret;
    updateSql(nextSql);
    setMenuOpen(false);
  }

  async function runPreview(): Promise<void> {
    const requestId = previewRequestRef.current + 1;
    previewRequestRef.current = requestId;
    const sqlToPreview = sql;

    setPreviewing(true);
    setPreviewResult(null);
    setPreviewError(undefined);

    try {
      const result = await preview(sqlToPreview);
      if (requestId === previewRequestRef.current) {
        setPreviewResult(result);
      }
    } catch (error: unknown) {
      if (requestId === previewRequestRef.current) {
        setPreviewError(errorMessage(error));
      }
    } finally {
      if (requestId === previewRequestRef.current) {
        setPreviewing(false);
      }
    }
  }

  const isEmpty = sql.trim().length === 0;
  const canSubmit = !isEmpty && unknownParameters.length === 0;

  return (
    <div className="ds-custom-sql-backdrop">
      <section
        className="ds-custom-sql-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ds-custom-sql-title"
      >
        <header className="ds-custom-sql-header">
          <h2 id="ds-custom-sql-title">Custom SQL</h2>
          <button
            type="button"
            className="ds-custom-sql-close"
            aria-label="Close custom SQL"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="ds-custom-sql-toolbar">
          <div className="ds-custom-sql-parameters">
            <button
              type="button"
              className="ds-custom-sql-parameters-button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-controls="ds-custom-sql-parameters-menu"
              disabled={parameters.length === 0}
              onClick={() => setMenuOpen((open) => !open)}
            >
              Parameters
            </button>
            {menuOpen && parameters.length > 0 && (
              <div
                id="ds-custom-sql-parameters-menu"
                className="ds-custom-sql-parameters-menu"
                role="menu"
                aria-label="Workbook parameters"
              >
                {parameters.map((parameter) => (
                  <button
                    key={parameter.name}
                    type="button"
                    role="menuitem"
                    className="ds-custom-sql-parameter"
                    onClick={() => insertParameter(parameter.name)}
                  >
                    {parameter.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="ds-custom-sql-editor">
          <label htmlFor="ds-custom-sql-textarea">SQL</label>
          <textarea
            id="ds-custom-sql-textarea"
            ref={textareaRef}
            className="ds-custom-sql-textarea"
            value={sql}
            rows={12}
            spellCheck={false}
            onChange={(event) => {
              rememberCaret(event.target);
              updateSql(event.target.value);
            }}
            onSelect={(event) => rememberCaret(event.currentTarget)}
          />
        </div>

        {unknownParameters.length > 0 && (
          <div
            className="ds-custom-sql-validation"
            data-testid="custom-sql-unknown-parameters"
            role="alert"
          >
            Unknown parameter {unknownParameters.length === 1 ? 'reference' : 'references'}:{' '}
            {unknownParameters
              .map((name) => `<Parameters.${name}>`)
              .join(', ')}
            . Choose a workbook parameter from the Parameters menu.
          </div>
        )}

        <div
          className="ds-custom-sql-preview"
          data-testid="custom-sql-preview"
          aria-live="polite"
        >
          {previewing ? (
            <DataGrid columns={[]} rows={[]} loading />
          ) : previewError !== undefined ? (
            <DataGrid columns={[]} rows={[]} error={previewError} />
          ) : previewResult !== null ? (
            <DataGrid
              columns={previewResult.columns}
              rows={previewResult.rows}
              truncated={previewResult.truncated}
            />
          ) : null}
        </div>

        <footer className="ds-custom-sql-footer">
          <button
            type="button"
            className="ds-custom-sql-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="ds-custom-sql-preview-button"
            disabled={isEmpty || previewing}
            onClick={() => {
              void runPreview();
            }}
          >
            Preview Results
          </button>
          <button
            type="button"
            className="ds-custom-sql-ok"
            disabled={!canSubmit}
            onClick={() => onOk(sql)}
          >
            OK
          </button>
        </footer>
      </section>
    </div>
  );
}

export default CustomSqlPanel;

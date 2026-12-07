// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useRef, useState } from 'react';
import DataGrid from '../datasource/DataGrid';
import type { PreviewResult } from '../datasource/types';
import './dialogs.css';

type ConnectionKind = 'postgres' | 'mysql' | 'trino' | 'duckdb';
type DatasourceMode = 'extract' | 'live';

interface CustomSqlDialogProps {
  parameters: { name: string }[];
  busy?: boolean;
  error?: string | null;
  /** The current data source's connection: the query runs on it, so no URL is asked for. */
  currentConnection?: { name: string };
  /** Starting query, e.g. SELECT * FROM the source's table. */
  initialSql?: string;
  /** Preview Results: runs the query on the current connection and returns its first rows. */
  onPreview?: (sql: string) => Promise<PreviewResult>;
  onSubmit: (req: {
    kind: ConnectionKind;
    url: string;
    sql: string;
    mode: DatasourceMode;
    name: string;
    useCurrent?: boolean;
  }) => void;
  onClose: () => void;
}

const URL_PLACEHOLDERS: Record<ConnectionKind, string> = {
  postgres: 'postgresql://user:password@host:5432/database',
  mysql: 'mysql://user:password@host:3306/database',
  trino: 'trino://user@host:8080/catalog/schema',
  duckdb: 'duckdb:///path/to/database.duckdb',
};

function findUnknownParameters(
  sql: string,
  parameters: { name: string }[],
): string[] {
  const known = new Set(parameters.map((parameter) => parameter.name));
  const unknown = new Set<string>();
  const pattern = /<Parameters\.([^>]+)>/g;
  let match = pattern.exec(sql);

  while (match) {
    const name = match[1];
    if (!known.has(name)) {
      unknown.add(name);
    }
    match = pattern.exec(sql);
  }

  return Array.from(unknown);
}

export function CustomSqlDialog({
  parameters,
  busy = false,
  error,
  currentConnection,
  initialSql = '',
  onPreview,
  onSubmit,
  onClose,
}: CustomSqlDialogProps) {
  const [kind, setKind] = useState<ConnectionKind>('postgres');
  const [url, setUrl] = useState('');
  const [name, setName] = useState('Custom SQL Query');
  const [mode, setMode] = useState<DatasourceMode>('live');
  const [sql, setSql] = useState(initialSql);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const sqlRef = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    const caret = pendingCaret.current;
    if (caret === null) {
      return;
    }

    pendingCaret.current = null;
    const textarea = sqlRef.current;
    if (textarea) {
      textarea.focus();
      textarea.setSelectionRange(caret, caret);
    }
  }, [sql]);

  const insertParameter = (parameterName: string) => {
    if (!parameterName) {
      return;
    }

    const textarea = sqlRef.current;
    const currentSql = textarea?.value ?? sql;
    const start = textarea?.selectionStart ?? currentSql.length;
    const end = textarea?.selectionEnd ?? currentSql.length;
    const token = `<Parameters.${parameterName}>`;

    pendingCaret.current = start + token.length;
    setSql(currentSql.slice(0, start) + token + currentSql.slice(end));
  };

  const unknownParameters = findUnknownParameters(sql, parameters);
  const cannotRun = busy || (!currentConnection && !url.trim()) || !sql.trim();

  const submit = () => {
    if (cannotRun) {
      return;
    }
    onSubmit({ kind, url, sql, mode, name, useCurrent: currentConnection ? true : undefined });
  };

  const runPreview = async () => {
    if (!onPreview || !sql.trim() || previewing) {
      return;
    }
    setPreviewing(true);
    setPreviewError(null);
    try {
      setPreview(await onPreview(sql));
    } catch (reason: unknown) {
      setPreview(null);
      setPreviewError(reason instanceof Error ? reason.message : 'The query could not be run.');
    } finally {
      setPreviewing(false);
    }
  };

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="custom-sql-dialog-title"
      >
        <div className="td-head">
          <h2 id="custom-sql-dialog-title">New Custom SQL</h2>
          <button
            type="button"
            className="td-btn"
            data-testid="cs-close"
            aria-label="Close"
            title="Close"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="td-body">
          {currentConnection ? (
            <div className="td-muted" data-testid="cs-current-connection">
              Connection: {currentConnection.name} (the current connection)
            </div>
          ) : null}
          {currentConnection ? null : (
            <>
          <div className="td-row">
            <div>
              <label className="td-label" htmlFor="cs-kind">
                Connection kind
              </label>
              <select
                id="cs-kind"
                className="td-input"
                data-testid="cs-kind"
                value={kind}
                onChange={(event) =>
                  setKind(event.target.value as ConnectionKind)
                }
              >
                <option value="postgres">PostgreSQL</option>
                <option value="mysql">MySQL</option>
                <option value="trino">Trino</option>
                <option value="duckdb">DuckDB</option>
              </select>
            </div>
            <div>
              <label className="td-label" htmlFor="cs-mode">
                Mode
              </label>
              <select
                id="cs-mode"
                className="td-input"
                data-testid="cs-mode"
                value={mode}
                onChange={(event) =>
                  setMode(event.target.value as DatasourceMode)
                }
              >
                <option value="live">Live</option>
                <option value="extract">Extract</option>
              </select>
            </div>
          </div>

          <label className="td-label" htmlFor="cs-url">
            Connection URL
          </label>
          <input
            id="cs-url"
            type="text"
            className="td-input"
            data-testid="cs-url"
            placeholder={URL_PLACEHOLDERS[kind]}
            value={url}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setUrl(event.target.value)}
          />

            </>
          )}
          <label className="td-label" htmlFor="cs-name">
            Data source name
          </label>
          <input
            id="cs-name"
            type="text"
            className="td-input"
            data-testid="cs-name"
            value={name}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />

          <label className="td-label" htmlFor="cs-sql">
            SQL query
          </label>
          <textarea
            id="cs-sql"
            ref={sqlRef}
            className="td-input"
            data-testid="cs-sql"
            rows={8}
            placeholder="SELECT * FROM your_table"
            value={sql}
            spellCheck={false}
            style={{ fontFamily: 'monospace', resize: 'vertical' }}
            onChange={(event) => setSql(event.target.value)}
          />

          <label className="td-label" htmlFor="cs-param">
            Insert Parameter
          </label>
          <select
            id="cs-param"
            className="td-input"
            data-testid="cs-param"
            value=""
            onChange={(event) => insertParameter(event.target.value)}
          >
            <option value="">Insert Parameter</option>
            {parameters.map((parameter) => (
              <option key={parameter.name} value={parameter.name}>
                {parameter.name}
              </option>
            ))}
          </select>
          <div className="td-muted">
            Parameters are inserted as literals into the SQL query.
          </div>

          {unknownParameters.length > 0 && (
            <div
              className="td-muted"
              data-testid="cs-warning"
              role="alert"
            >
              Warning: unknown parameter
              {unknownParameters.length === 1 ? '' : 's'}:{' '}
              {unknownParameters.join(', ')}
            </div>
          )}

          {onPreview && (
            <div>
              <button
                type="button"
                className="td-btn"
                data-testid="cs-preview"
                disabled={!sql.trim() || previewing}
                onClick={() => void runPreview()}
              >
                {previewing ? 'Running…' : 'Preview Results'}
              </button>
            </div>
          )}
          {previewError && (
            <div className="td-error" data-testid="cs-preview-error" role="alert">
              {previewError}
            </div>
          )}
          {preview && (
            <div data-testid="cs-preview-grid" style={{ maxHeight: 220, overflow: 'auto' }}>
              <DataGrid columns={preview.columns} rows={preview.rows} truncated={preview.truncated} />
            </div>
          )}

          {error && (
            <div className="td-error" data-testid="cs-error" role="alert">
              {error}
            </div>
          )}
        </div>

        <div className="td-foot">
          <button
            type="button"
            className="td-btn"
            data-testid="cs-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="cs-submit"
            disabled={cannotRun}
            aria-busy={busy || undefined}
            onClick={submit}
          >
            {busy ? 'Running…' : 'Run'}
          </button>
        </div>
      </div>
    </div>
  );
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { previewData } from './api';
import {
  previewModel as previewModelRequest,
  publishRevision,
  runExtractWithOptions,
} from './api2';
import CustomSqlPanel from './CustomSqlPanel';
import DataGrid from './DataGrid';
import ExtractSettingsDialog from './ExtractSettings';
import FiltersDialog from './FiltersDialog';
import ModelEditor from './model/ModelEditor';
import type { ModelTableInfo } from './model/ModelEditor';
import type { Model } from './model/types';
import ServerDialog from './ServerDialog';
import type {
  ColumnInfo,
  ExtractRun,
  ExtractSettings as ExtractSettingsData,
  PreviewResult,
  WorkbookDatasource,
} from './types';
import {
  connectionFormForDraft,
  connectionFormsForDraft,
  connectorKindForDraft,
  useEditDraft,
} from './useEditDraft';

export interface EditPublishedPageProps {
  id: number | string;
  onDone(info: { id: string; revision: number }): void;
  onCancel(): void;
  parameters: { name: string }[];
}

const EMPTY_COLUMNS: ColumnInfo[] = [];
const NUMERIC_TYPE = /int|double|float|real|decimal|numeric|number/i;

function safeMessage(error: unknown, password = ''): string {
  const message =
    error instanceof Error && error.message
      ? error.message
      : typeof error === 'string' && error
        ? error
        : 'Request failed';
  return password ? message.split(password).join('[password removed]') : message;
}

function tablesForModel(model: Model): ModelTableInfo[] {
  return model.tables.map((table) => {
    const qualifiedName =
      'table' in table && typeof table.table === 'string' ? table.table : '';
    const parts = qualifiedName.split('.');
    const schema =
      parts.length > 1 ? parts.slice(0, -1).join('.') : undefined;

    return {
      name: table.name,
      ...(schema ? { schema } : {}),
      ...(table.connection ? { connection: table.connection } : {}),
    };
  });
}

export function EditPublishedPage({
  id,
  onDone,
  onCancel,
  parameters,
}: EditPublishedPageProps) {
  const {
    draft,
    loading,
    error,
    dirty,
    options,
    updateTable,
    updateCustomSql,
    updateConnection,
    updateMode,
    updateExtract,
    updateFilters,
    updateModel,
    updateOptions,
  } = useEditDraft(id);
  const [serverOpen, setServerOpen] = useState(false);
  const [sqlOpen, setSqlOpen] = useState(false);
  const [extractOpen, setExtractOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [comment, setComment] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [previewResult, setPreviewResult] = useState<PreviewResult | null>(null);
  const [previewError, setPreviewError] = useState<string | undefined>();
  const [previewing, setPreviewing] = useState(false);
  const [lastRun, setLastRun] = useState<ExtractRun | null>(null);
  const previewRequest = useRef(0);
  const previewLoadedFor = useRef<string | null>(null);

  const previewParameters = useMemo<Record<string, unknown>>(() => {
    const values: Record<string, unknown> = {};
    draft?.parameters.forEach((parameter) => {
      values[parameter.name] = parameter.value;
    });
    parameters.forEach((parameter) => {
      if (!(parameter.name in values)) {
        values[parameter.name] = null;
      }
    });
    return values;
  }, [draft, parameters]);

  const refreshPreview = useCallback(async (): Promise<void> => {
    if (!draft) {
      return;
    }
    const requestId = previewRequest.current + 1;
    previewRequest.current = requestId;

    // ModelEditor owns previews for model-backed data sources.
    if (draft.model) {
      setPreviewResult(null);
      setPreviewError(undefined);
      setPreviewing(false);
      return;
    }

    if (!draft.table.trim() && !draft.customSql.trim()) {
      setPreviewResult(null);
      setPreviewError(undefined);
      setPreviewing(false);
      return;
    }

    setPreviewing(true);
    setPreviewError(undefined);
    try {
      const result = await previewData(
        connectionFormForDraft(draft),
        draft.table,
        draft.customSql,
        previewParameters,
      );
      if (requestId === previewRequest.current) {
        setPreviewResult(result);
      }
    } catch (caught: unknown) {
      if (requestId === previewRequest.current) {
        setPreviewResult(null);
        setPreviewError(safeMessage(caught, draft.connection.password ?? ''));
      }
    } finally {
      if (requestId === previewRequest.current) {
        setPreviewing(false);
      }
    }
  }, [draft, previewParameters]);

  useEffect(() => {
    if (!draft) {
      previewLoadedFor.current = null;
      return;
    }
    const key = String(draft.id);
    if (previewLoadedFor.current === key) {
      return;
    }
    previewLoadedFor.current = key;
    void refreshPreview();
  }, [draft, refreshPreview]);

  const handleModelPreview = useCallback(
    async (model: Model, logicalId?: string): Promise<PreviewResult> => {
      if (!draft) {
        throw new Error('The published data source is still loading.');
      }
      const result = await previewModelRequest({
        model,
        connections: connectionFormsForDraft(draft),
        ...(logicalId === undefined ? {} : { logicalId }),
        limit: 100,
      });
      setPreviewResult(result);
      setPreviewError(undefined);
      return result;
    },
    [draft],
  );

  const editorTables = useMemo<ModelTableInfo[]>(
    () => (draft?.model ? tablesForModel(draft.model) : []),
    [draft?.model],
  );

  const fieldsOf = useCallback(
    (_tableId: string): string[] =>
      (previewResult?.columns ?? EMPTY_COLUMNS).map((column) => column.name),
    [previewResult],
  );

  async function handlePublish(): Promise<void> {
    if (!draft || !dirty || publishing) {
      return;
    }
    setPublishing(true);
    setPublishError(null);
    try {
      const result = await publishRevision(id, draft, comment);
      onDone(result);
    } catch (caught: unknown) {
      setPublishError(safeMessage(caught, draft.connection.password ?? ''));
    } finally {
      setPublishing(false);
    }
  }

  async function handleExtractUpdate(
    settings: ExtractSettingsData,
  ): Promise<void> {
    if (!draft) {
      return;
    }
    updateExtract(settings);
    const datasource: WorkbookDatasource = {
      id: `pub-${draft.id}`,
      name: draft.name,
      published: { id: String(draft.id) },
      kind: draft.kind,
      table: draft.table,
      custom_sql: draft.customSql,
      mode: 'extract',
      extract: settings,
      filters: draft.filters,
      parameters: draft.parameters,
    };
    try {
      const run = await runExtractWithOptions(
        datasource,
        settings.mode,
        settings.key,
        options,
      );
      setLastRun(run);
    } catch (caught: unknown) {
      throw new Error(safeMessage(caught, draft.connection.password ?? ''));
    }
  }

  if (loading || !draft) {
    return (
      <div className="ds-edit-published ds-edit-published--loading">
        {error ? (
          <p className="ds-edit-published__error" role="alert">{error}</p>
        ) : (
          <p role="status">Loading data source…</p>
        )}
        <button type="button" className="ds-button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    );
  }

  const connection = draft.connection;
  const model = draft.model;
  const previewColumns = previewResult?.columns ?? EMPTY_COLUMNS;
  const visibleMeasures = previewColumns
    .filter((column) => NUMERIC_TYPE.test(column.type))
    .map((column) => column.name);
  const visibleDimensions = previewColumns
    .filter((column) => !NUMERIC_TYPE.test(column.type))
    .map((column) => column.name);
  const usedFields = previewColumns.map((column) => column.name);
  const hasRelation = Boolean(draft.table.trim() || draft.customSql.trim());

  return (
    <div className="ds-edit-published">
      <header className="ds-edit-published__header">
        <div>
          <h1>{draft.name}</h1>
          <p data-testid="ds-edit-revision">Revision {draft.revision}</p>
        </div>
        <div className="ds-edit-published__actions">
          <button type="button" className="ds-button" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="ds-button ds-button-primary"
            data-testid="ds-edit-publish"
            disabled={!dirty || publishing}
            aria-busy={publishing}
            onClick={() => void handlePublish()}
          >
            {publishing ? 'Publishing…' : 'Publish changes'}
          </button>
        </div>
      </header>

      {publishError && (
        <p className="ds-edit-published__error" role="alert">{publishError}</p>
      )}

      <main className="ds-edit-published__body">
        <section className="ds-edit-published__section" data-testid="ds-edit-connection">
          <h2>Connection</h2>
          <p data-testid="ds-edit-connection-summary">
            {draft.kind} · {connection.host || '—'}
            {connection.port > 0 ? `:${connection.port}` : ''} ·{' '}
            {connection.database || '—'}
          </p>
          {connection.schema && <p>Schema: {connection.schema}</p>}
          <button type="button" className="ds-button" onClick={() => setServerOpen(true)}>
            Edit connection…
          </button>
        </section>

        {model ? (
          <section
            className="ds-edit-published__section"
            data-testid="ds-edit-model"
          >
            <h2>Model (relationships, joins, unions)</h2>
            <ModelEditor
              model={model}
              onChange={updateModel}
              tables={editorTables}
              fieldsOf={fieldsOf}
              previewModel={handleModelPreview}
            />
          </section>
        ) : (
          <section className="ds-edit-published__section" data-testid="ds-edit-data">
            <h2>Data</h2>
            {draft.customSql ? (
              <pre className="ds-edit-published__sql">{draft.customSql}</pre>
            ) : (
              <div className="ds-field">
                <label htmlFor="ds-edit-table">Table</label>
                <input
                  id="ds-edit-table"
                  data-testid="ds-edit-table"
                  type="text"
                  value={draft.table}
                  autoComplete="off"
                  onChange={(event) => updateTable(event.target.value)}
                />
              </div>
            )}
            <button type="button" className="ds-button" onClick={() => setSqlOpen(true)}>
              Edit custom SQL
            </button>
          </section>
        )}

        {!model && (
          <section className="ds-edit-published__section" data-testid="ds-edit-preview">
            <h2>Preview</h2>
            <button
              type="button"
              className="ds-button"
              disabled={!hasRelation || previewing}
              onClick={() => void refreshPreview()}
            >
              Refresh preview
            </button>
            <DataGrid
              columns={previewColumns}
              rows={previewResult?.rows ?? []}
              truncated={previewResult?.truncated ?? false}
              loading={previewing}
              error={previewError}
            />
          </section>
        )}

        <section className="ds-edit-published__section">
          <h2>Data mode</h2>
          <fieldset className="ds-edit-published__mode">
            <legend className="ds-edit-published__sr-only">Data mode</legend>
            <label>
              <input
                type="radio"
                name="ds-edit-mode"
                checked={draft.mode === 'live'}
                onChange={() => updateMode('live')}
              />
              Live
            </label>
            <label>
              <input
                type="radio"
                name="ds-edit-mode"
                checked={draft.mode === 'extract'}
                onChange={() => updateMode('extract')}
              />
              Extract
            </label>
          </fieldset>
          <button type="button" className="ds-button" onClick={() => setExtractOpen(true)}>
            Extract settings…
          </button>
        </section>

        <section className="ds-edit-published__section" data-testid="ds-edit-filters">
          <h2>Filters</h2>
          <p>
            {draft.filters.length} {draft.filters.length === 1 ? 'filter' : 'filters'}
          </p>
          <button type="button" className="ds-button" onClick={() => setFiltersOpen(true)}>
            Edit filters…
          </button>
        </section>

        <section className="ds-edit-published__section">
          <label htmlFor="ds-edit-comment">Comment</label>
          <textarea
            id="ds-edit-comment"
            data-testid="ds-edit-comment"
            rows={3}
            value={comment}
            disabled={publishing}
            onChange={(event) => setComment(event.target.value)}
          />
        </section>
      </main>

      {serverOpen && (
        <ServerDialog
          kind={connectorKindForDraft(draft)}
          initial={connectionFormForDraft(draft)}
          onClose={() => setServerOpen(false)}
          onConnect={(form) => {
            updateConnection(form);
            previewLoadedFor.current = null;
            setServerOpen(false);
          }}
        />
      )}

      {sqlOpen && (
        <CustomSqlPanel
          parameters={parameters}
          initialSql={draft.customSql}
          preview={(sql) =>
            previewData(connectionFormForDraft(draft), '', sql, previewParameters)
          }
          onClose={() => setSqlOpen(false)}
          onOk={(sql) => {
            updateCustomSql(sql);
            previewLoadedFor.current = null;
            setSqlOpen(false);
          }}
        />
      )}

      {extractOpen && (
        <ExtractSettingsDialog
          columns={previewColumns}
          settings={draft.extract}
          lastRun={lastRun ?? undefined}
          onChange={updateExtract}
          onUpdateNow={handleExtractUpdate}
          onClose={() => setExtractOpen(false)}
          options={options}
          onOptionsChange={updateOptions}
          visibleDimensions={visibleDimensions}
          visibleMeasures={visibleMeasures}
          usedFields={usedFields}
        />
      )}

      {filtersOpen && (
        <FiltersDialog
          fields={previewColumns}
          filters={draft.filters}
          onClose={() => setFiltersOpen(false)}
          onSave={(filters) => {
            updateFilters(filters);
            setFiltersOpen(false);
          }}
        />
      )}
    </div>
  );
}

export default EditPublishedPage;

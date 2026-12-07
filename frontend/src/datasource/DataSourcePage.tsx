// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useMemo, useState } from 'react';
import type { DragEvent } from 'react';
import { fetchTables, previewData } from './api';
import {
  createDatasource,
  previewModel as previewModelRequest,
} from './api2';
import ConnectPane from './ConnectPane';
import CustomSqlPanel from './CustomSqlPanel';
import DataGrid from './DataGrid';
import ExtractSettings from './ExtractSettings';
import FiltersDialog from './FiltersDialog';
import ModelEditor from './model/ModelEditor';
import { emptyModel } from './model/types';
import type { Model, PhysicalTable } from './model/types';
import PublishedPicker from './PublishedPicker';
import ServerDialog from './ServerDialog';
import TableList, { TABLE_DRAG_TYPE } from './TableList';
import { useDatasourceBuilder } from './useDatasourceBuilder';
import type {
  ConnectionForm,
  ConnectorKind,
  TableInfo,
  WorkbookDatasource,
} from './types';
import type {
  DatasourceConnections,
  DatasourceDraftWithModel,
  WorkbookDatasourceWithModel,
} from './types2';
import './DataSourcePage.css';

export interface DataSourcePageProps {
  parameters: { name: string; value?: unknown }[];
  onDone(ds: WorkbookDatasource): void;
  initialKinds?: ConnectorKind[];
}

interface AdditionalConnection {
  key: string;
  form: ConnectionForm;
  name: string;
  tables: TableInfo[];
}

interface ConnectionGroup {
  key: string;
  name: string;
  tables: TableInfo[];
}

interface PhysicalInput {
  name: string;
  connection?: string;
  table?: string;
  customSql?: string;
}

function qualified(table: TableInfo): string {
  return table.schema ? `${table.schema}.${table.name}` : table.name;
}

function nextId(items: { id: string }[], prefix: string): string {
  let index = items.length + 1;
  while (items.some((item) => item.id === `${prefix}${index}`)) {
    index += 1;
  }
  return `${prefix}${index}`;
}

function addPhysical(model: Model, input: PhysicalInput): Model {
  const tableId = nextId(model.tables, 't');
  const logicalId = nextId(model.logical, 'l');
  const connection = input.connection ? { connection: input.connection } : {};
  const table: PhysicalTable =
    input.customSql !== undefined
      ? {
          id: tableId,
          name: input.name,
          custom_sql: input.customSql,
          ...connection,
        }
      : {
          id: tableId,
          name: input.name,
          table: input.table ?? '',
          ...connection,
        };
  return {
    ...model,
    tables: [...model.tables, table],
    logical: [
      ...model.logical,
      {
        id: logicalId,
        name: input.name,
        physical: { root: tableId, joins: [], unions: [] },
      },
    ],
  };
}

function connectionNameFor(form: ConnectionForm): string {
  if (form.host.trim()) {
    return form.host.trim();
  }
  const database = form.database.trim();
  return database.split(/[\\/]/).filter(Boolean).pop() || database || form.kind;
}

function safeMessage(cause: unknown, password = ''): string {
  let message =
    cause instanceof Error && cause.message
      ? cause.message
      : typeof cause === 'string' && cause
        ? cause
        : 'The request failed.';
  if (password) {
    message = message.split(password).join('[password removed]');
    const encoded = encodeURIComponent(password);
    if (encoded !== password) {
      message = message.split(encoded).join('[password removed]');
    }
  }
  return message;
}

function parameterType(value: unknown): string {
  if (typeof value === 'number') {
    return 'number';
  }
  if (typeof value === 'boolean') {
    return 'boolean';
  }
  return 'string';
}

export default function DataSourcePage({
  parameters,
  onDone,
  initialKinds,
}: DataSourcePageProps) {
  const builder = useDatasourceBuilder({ parameters, onDone, initialKinds });
  const [modelMode, setModelMode] = useState(false);
  const [model, setModel] = useState<Model>(() => emptyModel());
  const [additional, setAdditional] = useState<AdditionalConnection[]>([]);
  const [addingConnection, setAddingConnection] = useState(false);
  const [additionalConnecting, setAdditionalConnecting] = useState(false);
  const [customSqlConnection, setCustomSqlConnection] = useState('c1');
  const [localError, setLocalError] = useState<string | null>(null);
  const [modelSaving, setModelSaving] = useState(false);
  const [modelCreated, setModelCreated] =
    useState<WorkbookDatasourceWithModel | null>(null);

  const connections = useMemo<DatasourceConnections>(() => {
    const result: DatasourceConnections = {};
    if (builder.form) {
      result.c1 = builder.form;
    }
    additional.forEach((item) => {
      result[item.key] = item.form;
    });
    return result;
  }, [additional, builder.form]);

  const groups = useMemo<ConnectionGroup[]>(
    () => [
      ...(builder.form
        ? [
            {
              key: 'c1',
              name: builder.connectionName,
              tables: builder.tables,
            },
          ]
        : []),
      ...additional.map((item) => ({
        key: item.key,
        name: item.name,
        tables: item.tables,
      })),
    ],
    [additional, builder.connectionName, builder.form, builder.tables],
  );

  const modelTables = useMemo(
    () =>
      groups.flatMap((group) =>
        group.tables.map((table) => ({
          ...table,
          connection: group.key,
          connectionName: group.name,
        })),
      ),
    [groups],
  );

  const handleModelChange = useCallback((next: Model) => {
    setModel(next);
    setModelCreated(null);
  }, []);

  const fieldsOf = useCallback(
    (tableId: string): string[] => {
      const physical = model.tables.find((table) => table.id === tableId);
      if (!physical) {
        // a table that is being dropped on the canvas has no id in the model yet: look it up by its qualified name
        for (const group of groups) {
          const info = group.tables.find((table) => qualified(table) === tableId || table.name === tableId);
          if (info) return info.columns.map((column) => column.name);
        }
        return [];
      }
      if (typeof physical.table !== 'string') {
        return [];
      }
      const group =
        groups.find((candidate) => candidate.key === physical.connection) ??
        groups[0];
      const info = group?.tables.find(
        (table) => qualified(table) === physical.table,
      );
      return info?.columns.map((column) => column.name) ?? [];
    },
    [groups, model.tables],
  );

  const previewLogical = useCallback(
    (next: Model, logicalId?: string) =>
      previewModelRequest({
        model: next,
        connections,
        logicalId,
        limit: 100,
      }),
    [connections],
  );

  function toggleModelMode(): void {
    const next = !modelMode;
    if (next && model.tables.length === 0 && builder.relation) {
      const relation = builder.relation;
      setModel(
        addPhysical(emptyModel(), {
          name: relation.label,
          connection: 'c1',
          table: relation.customSql ? undefined : relation.table,
          customSql: relation.customSql || undefined,
        }),
      );
    }
    setModelMode(next);
    setModelCreated(null);
  }

  function addTableToModel(table: TableInfo, connection: string): void {
    setModel((current) =>
      addPhysical(current, {
        name: table.name,
        table: qualified(table),
        connection,
      }),
    );
    setModelCreated(null);
  }

  function openCustomSql(connection: string): void {
    setCustomSqlConnection(connection);
    builder.openCustomSql();
  }

  function handleCustomSqlOk(sql: string): void {
    if (!modelMode) {
      builder.customSqlOk(sql);
      return;
    }
    builder.closeCustomSql();
    setModel((current) =>
      addPhysical(current, {
        name: 'Custom SQL Query',
        customSql: sql,
        connection: customSqlConnection,
      }),
    );
    setModelCreated(null);
  }

  function previewCustomSqlForModel(sql: string) {
    const form = connections[customSqlConnection] ?? builder.form;
    if (!form) {
      throw new Error('Connect to a server before previewing custom SQL.');
    }
    const values = Object.fromEntries(
      parameters.map((parameter) => [parameter.name, parameter.value ?? '']),
    );
    return previewData(form, '', sql, values, 100);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    const raw = event.dataTransfer.getData(TABLE_DRAG_TYPE);
    if (!raw) {
      return;
    }
    try {
      const dragged = JSON.parse(raw) as { schema?: unknown; name?: unknown };
      if (typeof dragged.name !== 'string') {
        return;
      }
      const schema = typeof dragged.schema === 'string' ? dragged.schema : '';
      const table = builder.tables.find(
        (candidate) =>
          candidate.name === dragged.name && candidate.schema === schema,
      );
      if (table) {
        builder.addTable(table);
      }
    } catch {
      // Ignore foreign or malformed drag payloads.
    }
  }

  function handleGroupDragStart(
    event: DragEvent<HTMLDivElement>,
    connection: string,
  ): void {
    const raw = event.dataTransfer.getData(TABLE_DRAG_TYPE);
    if (!raw) {
      return;
    }
    try {
      const dragged = JSON.parse(raw) as { schema?: unknown; name?: unknown };
      if (typeof dragged.name !== 'string') {
        return;
      }
      event.dataTransfer.setData(
        TABLE_DRAG_TYPE,
        JSON.stringify({
          schema: typeof dragged.schema === 'string' ? dragged.schema : '',
          name: dragged.name,
          connection,
        }),
      );
    } catch {
      // Leave the original payload untouched.
    }
  }

  function openAdditionalConnection(): void {
    const kind =
      builder.kinds.find((candidate) => candidate.kind === builder.form?.kind) ??
      builder.kinds[0];
    if (!kind) {
      setLocalError('No server connectors are available.');
      return;
    }
    setAddingConnection(true);
    builder.openServer(kind);
  }

  async function connectAdditional(form: ConnectionForm): Promise<void> {
    if (additionalConnecting) {
      return;
    }
    setAdditionalConnecting(true);
    setAddingConnection(false);
    builder.closeServer();
    setLocalError(null);
    try {
      const tables = await fetchTables(form);
      setAdditional((current) => {
        let index = current.length + 2;
        while (current.some((item) => item.key === `c${index}`)) {
          index += 1;
        }
        return [
          ...current,
          {
            key: `c${index}`,
            form,
            name: connectionNameFor(form),
            tables,
          },
        ];
      });
      setModelCreated(null);
    } catch (cause: unknown) {
      setLocalError(safeMessage(cause, form.password));
    } finally {
      setAdditionalConnecting(false);
    }
  }

  function closeServer(): void {
    setAddingConnection(false);
    builder.closeServer();
  }

  function dismissError(): void {
    builder.dismissError();
    setLocalError(null);
  }

  async function goToWorksheet(): Promise<void> {
    if (!modelMode) {
      await builder.goToWorksheet();
      return;
    }
    const primaryForm = builder.form;
    if (modelSaving || model.logical.length === 0 || !primaryForm) {
      return;
    }
    setModelSaving(true);
    setLocalError(null);
    builder.dismissError();
    try {
      if (modelCreated) {
        onDone(modelCreated);
        return;
      }
      const first = model.tables[0];
      const draft: DatasourceDraftWithModel = {
        name: builder.name.trim() || builder.connectionName || 'Data source',
        connection: primaryForm,
        table: first && typeof first.table === 'string' ? first.table : '',
        customSql:
          first && typeof first.custom_sql === 'string' ? first.custom_sql : '',
        parameters: parameters.map((parameter) => ({
          name: parameter.name,
          type: parameterType(parameter.value),
          value: parameter.value ?? '',
        })),
        mode: builder.mode,
        extract: builder.extract,
        filters: builder.filters,
        model,
        connections,
      };
      const created = await createDatasource(draft);
      const result: WorkbookDatasourceWithModel = {
        ...created,
        model,
        connections,
      };
      setModelCreated(result);
      onDone(result);
    } catch (cause: unknown) {
      setLocalError(safeMessage(cause, primaryForm.password));
    } finally {
      setModelSaving(false);
    }
  }

  const error = builder.error || localError;
  const saving = builder.saving || modelSaving;

  return (
    <div className={`ds-page ds-page--${builder.phase}`}>
      {error && (
        <div className="ds-error-banner" data-testid="ds-error-banner" role="alert">
          <span>{error}</span>
          <button type="button" aria-label="Dismiss error" onClick={dismissError}>
            ×
          </button>
        </div>
      )}

      {builder.phase === 'connect' ? (
        <main className="ds-connect-shell" aria-busy={builder.uploading}>
          <header className="ds-connect-heading">
            <span className="ds-brand">ChartLane</span>
            <h1>Connect to Data</h1>
            <p>Create a data source for this workbook.</p>
          </header>
          {(builder.connecting || builder.uploading) && (
            <div className="ds-busy-status" role="status" data-testid="ds-busy">
              {builder.uploading ? 'Uploading file…' : 'Connecting…'}
            </div>
          )}
          {builder.kindsLoading ? (
            <div className="ds-busy-status" role="status">
              Loading connectors…
            </div>
          ) : (
            <ConnectPane
              kinds={builder.kinds}
              onFile={(file, options) => {
                void builder.upload(file, options);
              }}
              onServer={builder.openServer}
              onPublished={builder.openPublished}
            />
          )}
        </main>
      ) : (
        <main className="ds-builder" aria-busy={saving}>
          <header className="ds-topbar">
            <span className="ds-brand">ChartLane</span>
            <div className="ds-name-field">
              <label htmlFor="ds-name">Data source name</label>
              <input
                id="ds-name"
                data-testid="ds-name"
                value={builder.name}
                onChange={(event) => {
                  builder.changeName(event.target.value);
                  setModelCreated(null);
                }}
              />
            </div>
            <button
              type="button"
              className={`ds-button ds-m-relationships-toggle${
                modelMode ? ' ds-is-active' : ''
              }`}
              data-testid="ds-relationships-toggle"
              aria-pressed={modelMode}
              onClick={toggleModelMode}
            >
              Relationships
            </button>
            <div className="ds-mode-toggle" aria-label="Connection mode">
              <button
                type="button"
                data-testid="ds-mode-live"
                className={builder.mode === 'live' ? 'ds-is-active' : ''}
                aria-pressed={builder.mode === 'live'}
                onClick={() => {
                  builder.chooseMode('live');
                  setModelCreated(null);
                }}
              >
                Live
              </button>
              <button
                type="button"
                data-testid="ds-mode-extract"
                className={builder.mode === 'extract' ? 'ds-is-active' : ''}
                aria-pressed={builder.mode === 'extract'}
                onClick={() => {
                  builder.chooseMode('extract');
                  setModelCreated(null);
                }}
              >
                Extract
              </button>
            </div>
            <button
              type="button"
              className="ds-button"
              data-testid="ds-filters-button"
              onClick={builder.openFilters}
            >
              Filters ({builder.filters.length}) Add
            </button>
            <button
              type="button"
              className="ds-button ds-button-primary ds-go-worksheet"
              data-testid="ds-go-worksheet"
              disabled={
                modelMode
                  ? model.logical.length === 0 || modelSaving
                  : !builder.relation || builder.saving
              }
              onClick={() => {
                void goToWorksheet();
              }}
            >
              {saving ? 'Saving…' : 'Go to Worksheet'}
            </button>
          </header>

          <aside className="ds-tables-pane" aria-busy={additionalConnecting}>
            {modelMode ? (
              <>
                {groups.map((group) => (
                  <div
                    key={group.key}
                    className="ds-m-connection-group"
                    data-testid={`ds-connection-group-${group.key}`}
                    onDragStart={(event) =>
                      handleGroupDragStart(event, group.key)
                    }
                  >
                    <TableList
                      connectionName={group.name}
                      tables={group.tables}
                      onAdd={(table) => addTableToModel(table, group.key)}
                      onNewCustomSql={() => openCustomSql(group.key)}
                    />
                  </div>
                ))}
                <button
                  type="button"
                  className="ds-button ds-m-add-connection"
                  data-testid="ds-add-connection"
                  disabled={additionalConnecting}
                  onClick={openAdditionalConnection}
                >
                  Add connection
                </button>
              </>
            ) : (
              <TableList
                connectionName={builder.connectionName}
                tables={builder.tables}
                selected={builder.relation?.table}
                onAdd={builder.addTable}
                onNewCustomSql={builder.openCustomSql}
              />
            )}
          </aside>

          {modelMode ? (
            <div
              className="ds-canvas ds-m-model-canvas"
              aria-label="Relationships canvas"
            >
              <ModelEditor
                model={model}
                onChange={handleModelChange}
                tables={modelTables}
                fieldsOf={fieldsOf}
                previewModel={previewLogical}
              />
            </div>
          ) : (
            <>
              <div
                className="ds-canvas"
                data-testid="ds-canvas"
                aria-label="Relation canvas"
                onDragOver={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'copy';
                }}
                onDrop={handleDrop}
              >
                {builder.relation ? (
                  <section
                    className="ds-relation-card"
                    data-testid="ds-relation-card"
                  >
                    <span className="ds-relation-icon" aria-hidden="true">
                      {builder.relation.customSql ? 'SQL' : '▦'}
                    </span>
                    <strong>{builder.relation.label}</strong>
                    <button
                      type="button"
                      className="ds-relation-remove"
                      aria-label="Remove relation"
                      onClick={builder.removeRelation}
                    >
                      ×
                    </button>
                  </section>
                ) : (
                  <div className="ds-canvas-empty">
                    <strong>Drag tables here</strong>
                    <span>or double-click a table to add it</span>
                  </div>
                )}
              </div>
              <section className="ds-preview-pane" aria-label="Preview">
                <DataGrid
                  columns={builder.preview?.columns ?? []}
                  rows={builder.preview?.rows ?? []}
                  truncated={builder.preview?.truncated ?? false}
                  loading={builder.previewLoading}
                />
              </section>
            </>
          )}
        </main>
      )}

      {builder.serverKind && (
        <ServerDialog
          kind={builder.serverKind}
          onConnect={(form) => {
            if (addingConnection) {
              void connectAdditional(form);
            } else {
              void builder.connect(form);
            }
          }}
          onClose={closeServer}
        />
      )}
      {builder.publishedOpen && (
        <PublishedPicker
          onPick={builder.pickPublished}
          onClose={builder.closePublished}
        />
      )}
      {builder.customSqlOpen && builder.form && (
        <CustomSqlPanel
          parameters={parameters}
          initialSql={modelMode ? '' : builder.relation?.customSql ?? ''}
          preview={
            modelMode ? previewCustomSqlForModel : builder.previewCustomSql
          }
          onOk={handleCustomSqlOk}
          onClose={builder.closeCustomSql}
        />
      )}
      {builder.filtersOpen && (
        <FiltersDialog
          fields={builder.previewColumns}
          filters={builder.filters}
          onSave={(filters) => {
            builder.saveFilters(filters);
            setModelCreated(null);
          }}
          onClose={builder.closeFilters}
        />
      )}
      {builder.extractOpen && (
        <ExtractSettings
          columns={builder.previewColumns}
          settings={builder.extract}
          lastRun={builder.lastRun}
          onChange={(settings) => {
            builder.changeExtract(settings);
            setModelCreated(null);
          }}
          onUpdateNow={builder.updateExtract}
          onClose={builder.closeExtract}
        />
      )}
    </div>
  );
}

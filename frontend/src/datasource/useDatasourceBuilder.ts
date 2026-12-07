// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useRef, useState } from 'react';
import {
  createDatasource,
  fetchKinds,
  fetchTables,
  previewData,
  runExtract,
  uploadFile,
} from './api';
import type {
  ConnectionForm,
  ConnectorKind,
  CreatedDatasource,
  DatasourceDraft,
  DatasourceFilter,
  DatasourceMode,
  ExtractRun,
  ExtractSettings as ExtractSettingsData,
  PreviewResult,
  TableInfo,
  WorkbookDatasource,
} from './types';

export interface BuilderParameter {
  name: string;
  value?: unknown;
}

export interface Relation {
  table: string;
  customSql: string;
  label: string;
}

interface BuilderOptions {
  parameters: BuilderParameter[];
  onDone(ds: WorkbookDatasource): void;
  initialKinds?: ConnectorKind[];
}

type DraftOverride = Pick<DatasourceDraft, 'mode' | 'extract'>;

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

function connectionNameFor(form: ConnectionForm): string {
  if (form.host.trim()) {
    return form.host.trim();
  }
  const database = form.database.trim();
  if (database) {
    return database.split(/[\\/]/).filter(Boolean).pop() || database;
  }
  return form.kind || 'Data source';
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

export function useDatasourceBuilder({
  parameters,
  onDone,
  initialKinds,
}: BuilderOptions) {
  const [kinds, setKinds] = useState<ConnectorKind[]>(initialKinds ?? []);
  const [kindsLoading, setKindsLoading] = useState(initialKinds === undefined);
  const [phase, setPhase] = useState<'connect' | 'connected'>('connect');
  const [serverKind, setServerKind] = useState<ConnectorKind | null>(null);
  const [publishedOpen, setPublishedOpen] = useState(false);
  const [customSqlOpen, setCustomSqlOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [extractOpen, setExtractOpen] = useState(false);
  const [form, setForm] = useState<ConnectionForm | null>(null);
  const [tables, setTables] = useState<TableInfo[]>([]);
  const [connectionName, setConnectionName] = useState('');
  const [name, setName] = useState('');
  const [relation, setRelation] = useState<Relation | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [mode, setMode] = useState<DatasourceMode>('live');
  const [extract, setExtract] = useState<ExtractSettingsData>({ mode: 'full', key: '' });
  const [filters, setFilters] = useState<DatasourceFilter[]>([]);
  const [created, setCreated] = useState<CreatedDatasource | null>(null);
  const [lastRun, setLastRun] = useState<ExtractRun | undefined>(undefined);
  const [connecting, setConnecting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previewRequest = useRef(0);

  const parameterValues = Object.fromEntries(
    parameters.map((parameter) => [parameter.name, parameter.value ?? '']),
  );
  const draftParameters = parameters.map((parameter) => ({
    name: parameter.name,
    type: parameterType(parameter.value),
    value: parameter.value ?? '',
  }));

  useEffect(() => {
    if (initialKinds !== undefined) {
      setKinds(initialKinds);
      setKindsLoading(false);
      return;
    }

    let active = true;
    setKindsLoading(true);
    void fetchKinds()
      .then((result) => {
        if (active) {
          setKinds(result);
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(safeMessage(cause));
        }
      })
      .finally(() => {
        if (active) {
          setKindsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [initialKinds]);

  function fail(cause: unknown, password = form?.password ?? ''): string {
    const message = safeMessage(cause, password);
    setError(message);
    return message;
  }

  function clearRelation(): void {
    previewRequest.current += 1;
    setRelation(null);
    setPreview(null);
    setPreviewLoading(false);
    setCreated(null);
    setFilters([]);
    setExtract({ mode: 'full', key: '' });
    setLastRun(undefined);
  }

  async function connect(nextForm: ConnectionForm): Promise<void> {
    if (connecting) {
      return;
    }
    setConnecting(true);
    setServerKind(null);
    setError(null);
    try {
      const result = await fetchTables(nextForm);
      clearRelation();
      setForm(nextForm);
      setTables(result);
      const nextName = connectionNameFor(nextForm);
      setConnectionName(nextName);
      setName(nextName);
      setMode('live');
      setPhase('connected');
    } catch (cause: unknown) {
      fail(cause, nextForm.password);
    } finally {
      setConnecting(false);
    }
  }

  function startRelation(next: Relation): void {
    if (!form) {
      return;
    }
    clearRelation();
    const request = ++previewRequest.current;
    setRelation(next);
    setPreviewLoading(true);
    setError(null);

    void previewData(form, next.table, next.customSql, parameterValues, 100)
      .then((result) => {
        if (request === previewRequest.current) {
          setPreview(result);
        }
      })
      .catch((cause: unknown) => {
        if (request === previewRequest.current) {
          fail(cause);
        }
      })
      .finally(() => {
        if (request === previewRequest.current) {
          setPreviewLoading(false);
        }
      });
  }

  function addTable(table: TableInfo): void {
    const qualified = table.schema ? `${table.schema}.${table.name}` : table.name;
    startRelation({ table: qualified, customSql: '', label: qualified });
  }

  async function previewCustomSql(sql: string): Promise<PreviewResult> {
    if (!form) {
      throw new Error('Connect to a server before previewing custom SQL.');
    }
    try {
      return await previewData(form, '', sql, parameterValues, 100);
    } catch (cause: unknown) {
      throw new Error(fail(cause));
    }
  }

  function customSqlOk(sql: string): void {
    setCustomSqlOpen(false);
    startRelation({ table: '', customSql: sql, label: 'Custom SQL Query' });
  }

  async function upload(file: File, options: { interpreter?: boolean } = {}): Promise<void> {
    if (uploading) {
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const result = await (options.interpreter ? uploadFile(file, options) : uploadFile(file));
      onDone({ id: String(result.id), name: result.name });
    } catch (cause: unknown) {
      fail(cause, '');
    } finally {
      setUploading(false);
    }
  }

  function pickPublished(source: { id: number | string; name: string }): void {
    const id = String(source.id);
    setPublishedOpen(false);
    onDone({ id, name: source.name, published: { id } });
  }

  function makeDraft(override?: DraftOverride): DatasourceDraft {
    if (!form || !relation) {
      throw new Error('Choose a table or custom SQL before continuing.');
    }
    return {
      name: name.trim() || connectionName || 'Data source',
      connection: form,
      table: relation.table,
      customSql: relation.customSql,
      parameters: draftParameters,
      mode: override?.mode ?? mode,
      extract: override?.extract ?? extract,
      filters,
    };
  }

  async function ensureCreated(override?: DraftOverride): Promise<CreatedDatasource> {
    if (created) {
      return created;
    }
    const datasource = await createDatasource(makeDraft(override));
    setCreated(datasource);
    return datasource;
  }

  async function goToWorksheet(): Promise<void> {
    if (saving || !relation) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      onDone(await ensureCreated());
    } catch (cause: unknown) {
      fail(cause);
    } finally {
      setSaving(false);
    }
  }

  async function updateExtract(settings: ExtractSettingsData): Promise<void> {
    setError(null);
    try {
      const datasource = await ensureCreated({ mode: 'extract', extract: settings });
      const run = await runExtract(datasource, settings);
      setMode('extract');
      setExtract(settings);
      setLastRun(run);
    } catch (cause: unknown) {
      throw new Error(fail(cause));
    }
  }

  function changeName(value: string): void {
    setName(value);
    setCreated(null);
  }

  function chooseMode(value: DatasourceMode): void {
    if (value !== mode) {
      setCreated(null);
    }
    setMode(value);
    if (value === 'extract') {
      setExtractOpen(true);
    }
  }

  function changeExtract(settings: ExtractSettingsData): void {
    setExtract(settings);
    setCreated(null);
  }

  function saveFilters(next: DatasourceFilter[]): void {
    setFilters(next);
    setCreated(null);
    setFiltersOpen(false);
  }

  return {
    kinds,
    kindsLoading,
    phase,
    form,
    tables,
    connectionName,
    name,
    relation,
    preview,
    previewColumns: preview?.columns ?? [],
    previewLoading,
    mode,
    extract,
    filters,
    lastRun,
    serverKind,
    publishedOpen,
    customSqlOpen,
    filtersOpen,
    extractOpen,
    connecting,
    uploading,
    saving,
    error,
    dismissError: () => setError(null),
    openServer: (kind: ConnectorKind) => setServerKind(kind),
    closeServer: () => setServerKind(null),
    openPublished: () => setPublishedOpen(true),
    closePublished: () => setPublishedOpen(false),
    openCustomSql: () => setCustomSqlOpen(true),
    closeCustomSql: () => setCustomSqlOpen(false),
    openFilters: () => setFiltersOpen(true),
    closeFilters: () => setFiltersOpen(false),
    closeExtract: () => setExtractOpen(false),
    connect,
    addTable,
    removeRelation: clearRelation,
    previewCustomSql,
    customSqlOk,
    upload,
    pickPublished,
    changeName,
    chooseMode,
    changeExtract,
    saveFilters,
    updateExtract,
    goToWorksheet,
  };
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { fetchPublishedDraft } from './api2';
import type { Model } from './model/types';
import type {
  ConnectionForm,
  ConnectorKind,
  DatasourceFilter,
  DatasourceMode,
  ExtractSettings,
} from './types';
import type {
  DatasourceConnections,
  DatasourceDraftPublished,
  ExtractOptions,
  PublishedConnection,
} from './types2';

export interface EditDraftController {
  draft: DatasourceDraftPublished | null;
  loading: boolean;
  error: string | null;
  dirty: boolean;
  options: ExtractOptions;
  updateTable(table: string): void;
  updateCustomSql(sql: string): void;
  updateConnection(form: ConnectionForm): void;
  updateMode(mode: DatasourceMode): void;
  updateExtract(settings: ExtractSettings): void;
  updateFilters(filters: DatasourceFilter[]): void;
  updateModel(model: Model): void;
  updateOptions(options: ExtractOptions): void;
}

function loadErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return typeof error === 'string' && error
    ? error
    : 'Could not load the published data source.';
}

function connectionFormForPublishedConnection(
  kind: string,
  connection: PublishedConnection,
): ConnectionForm {
  return {
    kind,
    host: connection.host,
    port: connection.port,
    database: connection.database,
    schema: connection.schema,
    user: connection.user,
    password: connection.password ?? '',
    credentials: connection.credentials,
    secretRef: '',
    identity: connection.identity,
    initialSql: connection.initialSql,
    options: { ...connection.options },
  };
}

export function connectionFormForDraft(
  draft: DatasourceDraftPublished,
): ConnectionForm {
  return connectionFormForPublishedConnection(draft.kind, draft.connection);
}

/** Convert the sanitized published connections into model-preview forms. */
export function connectionFormsForDraft(
  draft: DatasourceDraftPublished,
): DatasourceConnections {
  const forms: DatasourceConnections = {};
  Object.entries(draft.connections ?? {}).forEach(([key, connection]) => {
    forms[key] = connectionFormForPublishedConnection(draft.kind, connection);
  });
  return forms;
}

export function publishedConnectionForForm(
  form: ConnectionForm,
  current: PublishedConnection,
): PublishedConnection {
  const next: PublishedConnection = {
    ...current,
    host: form.host,
    port: form.port,
    database: form.database,
    schema: form.schema,
    identity: form.identity,
    initialSql: form.initialSql,
    options: { ...form.options },
    credentials: form.credentials ?? current.credentials,
    user: form.user,
  };

  if (form.password) {
    next.password = form.password;
    if (next.credentials === 'embedded') {
      next.hasCredentials = true;
    }
  } else {
    // An empty password deliberately preserves the existing stored secret.
    delete next.password;
  }
  return next;
}

export function connectorKindForDraft(
  draft: DatasourceDraftPublished,
): ConnectorKind {
  const isServer = draft.kind !== 'duckdb';
  const currentIdentity = draft.connection.identity;
  const fields: ConnectorKind['fields'] = isServer
    ? ['host', 'port', 'database', 'schema']
    : ['database'];
  const identity: ConnectorKind['identity'] =
    currentIdentity === 'none' ? ['none'] : ['none', currentIdentity];

  return {
    kind: draft.kind,
    label: draft.kind,
    defaultPort: draft.connection.port,
    fields,
    databaseLabel: !isServer
      ? 'Path'
      : draft.kind === 'trino'
        ? 'Catalog'
        : 'Database',
    identity,
    customSql: true,
    needsCredentials: isServer,
  };
}

export function useEditDraft(id: string | number): EditDraftController {
  const [draft, setDraft] = useState<DatasourceDraftPublished | null>(null);
  const [original, setOriginal] = useState<DatasourceDraftPublished | null>(
    null,
  );
  const [options, setOptions] = useState<ExtractOptions>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setDraft(null);
    setOriginal(null);
    setOptions({});
    setLoading(true);
    setError(null);

    void fetchPublishedDraft(id)
      .then((loaded) => {
        if (!active) {
          return;
        }
        setDraft(loaded);
        setOriginal(loaded);
        setLoading(false);
      })
      .catch((caught: unknown) => {
        if (!active) {
          return;
        }
        setError(loadErrorMessage(caught));
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [id]);

  const dirty = Boolean(
    draft &&
      original &&
      (JSON.stringify(draft) !== JSON.stringify(original) ||
        JSON.stringify(options) !== JSON.stringify({})),
  );

  function updateTable(table: string): void {
    setDraft((current) =>
      current ? { ...current, table, customSql: '' } : current,
    );
  }

  function updateCustomSql(customSql: string): void {
    setDraft((current) =>
      current ? { ...current, customSql, table: '' } : current,
    );
  }

  function updateConnection(form: ConnectionForm): void {
    setDraft((current) =>
      current
        ? {
            ...current,
            connection: publishedConnectionForForm(form, current.connection),
          }
        : current,
    );
  }

  function updateMode(mode: DatasourceMode): void {
    setDraft((current) => (current ? { ...current, mode } : current));
  }

  function updateExtract(extract: ExtractSettings): void {
    setDraft((current) => (current ? { ...current, extract } : current));
  }

  function updateFilters(filters: DatasourceFilter[]): void {
    setDraft((current) => (current ? { ...current, filters } : current));
  }

  function updateModel(model: Model): void {
    setDraft((current) => (current ? { ...current, model } : current));
  }

  function updateOptions(nextOptions: ExtractOptions): void {
    setOptions(nextOptions);
  }

  return {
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
  };
}

export default useEditDraft;

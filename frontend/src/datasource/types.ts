// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export type IdentityMode = 'none' | 'impersonate' | 'initial_sql';
export type ConnectionField = 'host' | 'port' | 'database' | 'schema';
export type DatasourceMode = 'live' | 'extract';
export type ExtractMode = 'full' | 'incremental';
export type FilterOperator = 'in' | 'not_in' | 'range' | 'contains';

export interface ConnectorKind {
  kind: string;
  label: string;
  defaultPort: number;
  fields: ConnectionField[];
  databaseLabel: string;
  identity: IdentityMode[];
  customSql: boolean;
  needsCredentials: boolean;
}

export interface ConnectionForm {
  kind: string;
  host: string;
  port: number;
  database: string;
  schema: string;
  user: string;
  password: string;
  credentials?: 'embedded' | 'prompt';
  secretRef: string;
  identity: IdentityMode;
  initialSql: string;
  options: Record<string, unknown>;
}

export interface ColumnInfo {
  name: string;
  type: string;
}

export interface TableInfo {
  schema: string;
  name: string;
  columns: ColumnInfo[];
}

export interface TablesResponse {
  tables: TableInfo[];
}

export interface TestConnectionResult {
  ok: boolean;
  serverInfo?: string;
  error?: string;
}

export interface PreviewResult {
  columns: ColumnInfo[];
  rows: unknown[][];
  truncated: boolean;
  ms: number;
}

export interface DatasourceParameter {
  name: string;
  type: string;
  value: unknown;
}

export interface ExtractSettings {
  mode: ExtractMode;
  key: string;
}

export interface DatasourceFilter {
  field: string;
  op: FilterOperator;
  values: unknown[];
}

export interface DatasourceDraft {
  name: string;
  connection: ConnectionForm;
  table: string;
  customSql: string;
  parameters: DatasourceParameter[];
  mode: DatasourceMode;
  extract: ExtractSettings;
  filters: DatasourceFilter[];
}

export interface StoredConnection {
  host: string;
  port: number;
  database: string;
  schema: string;
  secret_ref: string;
  identity: IdentityMode;
  initial_sql: string;
  options: Record<string, unknown>;
}

export interface PublishedReference {
  id: string;
}

/**
 * The common shape handed back to a workbook. Uploaded and published data
 * sources only need id/name; server-created data sources include the optional
 * fields below as returned by the connect API.
 */
export interface WorkbookDatasource {
  id: string;
  name: string;
  published?: PublishedReference;
  kind?: string;
  connection?: StoredConnection;
  table?: string;
  custom_sql?: string;
  mode?: DatasourceMode;
  extract?: ExtractSettings;
  filters?: DatasourceFilter[];
  parameters?: DatasourceParameter[];
}

export interface CreatedDatasource extends WorkbookDatasource {
  kind: string;
  connection: StoredConnection;
  mode: DatasourceMode;
  extract: ExtractSettings;
  filters: DatasourceFilter[];
  parameters: DatasourceParameter[];
}

export interface CreateDatasourceResponse {
  datasource: CreatedDatasource;
}

export interface ExtractRun {
  status: string;
  rows: number;
  rowsAdded: number;
  mode: ExtractMode;
  seconds: number;
  error?: string | null;
}

export interface ExtractRunResponse {
  run: ExtractRun;
}

export interface PublishedDatasource {
  id: string;
  name: string;
  project?: string;
  certified?: boolean;
  description?: string;
  owner?: string;
  updatedAt?: string;
}

export interface PublishedListResponse {
  items: PublishedDatasource[];
  total: number;
}

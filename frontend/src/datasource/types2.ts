// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { Model } from './model/types';
import type {
  ConnectionForm,
  CreatedDatasource,
  DatasourceDraft,
  DatasourceFilter,
  DatasourceMode,
  DatasourceParameter,
  ExtractSettings,
  IdentityMode,
  WorkbookDatasource,
} from './types';

export type ExtractAggregation = 'SUM' | 'AVG' | 'MIN' | 'MAX' | 'COUNT';

export interface ExtractAggregateOptions {
  enabled: boolean;
  dimensions: string[];
  measures: Record<string, ExtractAggregation>;
}

/** Options applied while building the SQL that fills an extract. */
export interface ExtractOptions {
  filters?: DatasourceFilter[];
  aggregate?: ExtractAggregateOptions;
  rowLimit?: number | null;
  hideUnused?: boolean;
  usedFields?: string[];
}

/** Connection forms keyed as c1, c2, ... in the order they were added. */
export type DatasourceConnections = Record<string, ConnectionForm>;

export interface DatasourceModelFields {
  model: Model;
  connections: DatasourceConnections;
}

export type DatasourceDraftWithModel = DatasourceDraft & DatasourceModelFields;

export type CreatedDatasourceWithModel =
  CreatedDatasource & DatasourceModelFields;

export type WorkbookDatasourceWithModel =
  WorkbookDatasource & DatasourceModelFields;

export interface PreviewModelRequest {
  model: Model;
  connections: DatasourceConnections;
  logicalId?: string;
  relationshipIndex?: number;
  limit?: number;
}

export type CredentialsMode = 'embedded' | 'prompt';

/**
 * Connection information exposed by the published-data-source editing API.
 * It never contains a secret reference. A password is only present when the
 * user intentionally supplies replacement credentials.
 */
export interface PublishedConnection {
  host: string;
  port: number;
  database: string;
  schema: string;
  identity: IdentityMode;
  initialSql: string;
  options: Record<string, unknown>;
  credentials: CredentialsMode;
  hasCredentials: boolean;
  user: string;
  password?: string;
}

/** Sanitized model connections, keyed as c1, c2, ... like the model itself. */
export type PublishedConnections = Record<string, PublishedConnection>;

export interface DatasourceDraftPublished {
  id: string | number;
  name: string;
  projectId: number;
  revision: number;
  kind: string;
  connection: PublishedConnection;
  table: string;
  customSql: string;
  parameters: DatasourceParameter[];
  mode: DatasourceMode;
  extract: ExtractSettings;
  filters: DatasourceFilter[];
  /** Present for v0.4 model-backed data sources; absent for legacy drafts. */
  model?: Model;
  /** Sanitized keyed connections sent back unchanged with a model revision. */
  connections?: PublishedConnections;
}

export interface PublishResult {
  id: string;
  revision: number;
}

export type ExtractFileAction = 'refresh' | 'append';

export interface CredentialsStatus {
  hasCredentials: boolean;
}

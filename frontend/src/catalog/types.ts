// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export const CATALOG_TYPES = [
  'datasource',
  'table',
  'field',
  'calc',
  'sheet',
  'workbook',
  'dashboard',
] as const;

export type CatalogType = (typeof CATALOG_TYPES)[number];

export const CATALOG_FILTERS = ['all', ...CATALOG_TYPES] as const;

export type CatalogFilter = 'all' | CatalogType;

export interface CatalogParent {
  id?: string | number;
  name?: string;
  kind?: string;
  type?: string;
  [key: string]: unknown;
}

export interface CatalogResult {
  type: CatalogType;
  id: string;
  name: string;
  parent: CatalogParent | null;
  detail: string;
  usedBy: number;
}

export interface SearchResponse {
  results: CatalogResult[];
}

export interface UsageWorkbook {
  id: string | number;
  name: string;
}

export interface UsageReport {
  workbook: UsageWorkbook;
  sheets: string[];
  dashboards: string[];
}

export interface UsageResponse {
  reports: UsageReport[];
}

export interface CatalogUsageQuery {
  table?: string;
  field?: string;
  datasource?: string | number;
}

export type LineageDirection = 'upstream' | 'downstream';

export type LineageNodeKind = CatalogType | 'column';

export interface LineageNode {
  id: string;
  kind: LineageNodeKind;
  name: string;
}

export interface LineageEdge {
  from: string;
  to: string;
  kind: 'contains' | 'derives' | 'uses';
}

export interface LineageResponse {
  node: LineageNode;
  nodes: LineageNode[];
  edges: LineageEdge[];
}

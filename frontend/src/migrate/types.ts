// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// Shape of GET /api/migrate/summary (backend/chartlane/migrate/state.py MigrationState.summary()).
export type Colour = 'green' | 'amber' | 'red';
export type Parity = 'match' | 'diff' | 'error' | 'pending';

export interface WorkbookRow {
  id: string;
  name: string;
  projectPath: string;
  colour: Colour;
  views: number;
  moved: boolean;
  chartlaneId: number | null;
  parity: Parity;
  codes: string[];
}

export interface DatasourceRow {
  id: string;
  name: string;
  projectPath: string;
  colour: Colour;
  moved: boolean;
  chartlaneId: number | null;
}

export interface WaveSummary {
  name: string;
  workbooks: WorkbookRow[];
  datasources: DatasourceRow[];
}

export interface MigrationTotals {
  workbooks: number;
  moved: number;
  parityMatch: number;
  parityDiff: number;
  parityPending: number;
  byColour: Record<Colour, number>;
}

export interface ExcludedItem {
  id: string;
  kind: string;
  name: string;
  reason: string;
  colour: Colour | null;
  codes: string[];
  projectPath: string;
}

export interface MigrationSummary {
  waves: WaveSummary[];
  excluded: ExcludedItem[];
  totals: MigrationTotals;
}

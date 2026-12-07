// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { applyCluster, autoK, canCluster, kmeans, withoutCluster, addCluster } from './cluster';
import { emptySheet } from './types';
import type { Pill, QueryResult } from './types';

const measure = (field: string): Pill => ({ field, agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null });

describe('cluster', () => {
  it('splits two obvious groups and numbers them by first appearance', () => {
    const labels = kmeans([[1, 1], [2, 2], [100, 90], [101, 99]], 2);
    expect(labels).toEqual([0, 0, 1, 1]);
    const jitter = (cx: number, cy: number) => Array.from({ length: 12 }, (_, i) => [cx + Math.sin(i * 12.9898) * 3, cy + Math.cos(i * 78.233) * 3]);
    expect(autoK([...jitter(0, 0), ...jitter(100, 90)])).toBe(2);
  });
  it('picks k by the Calinski-Harabasz index: three well-separated blobs give 3', () => {
    const blob = (cx: number, cy: number) => [[cx, cy], [cx + 1, cy], [cx, cy + 1], [cx + 1, cy + 1], [cx + 0.5, cy + 0.5]];
    const points = [...blob(0, 0), ...blob(50, 0), ...blob(25, 50)];
    expect(autoK(points)).toBe(3);
    expect(new Set(kmeans(points, 3)).size).toBe(3);
  });
  it('needs two measures; the engine never sees the Clusters pill', () => {
    const sheet = emptySheet('ds');
    sheet.columns = [measure('Sales')];
    expect(canCluster(sheet)).toBe(false);
    sheet.rows = [measure('Profit')];
    expect(canCluster(sheet)).toBe(true);
    const on = addCluster(sheet, 3);
    expect(on.marks.color?.field).toBe('Clusters');
    expect(withoutCluster(on).marks.color).toBeNull();
    expect((withoutCluster(on) as { cluster?: unknown }).cluster).toBeUndefined();
  });
  it('appends a Clusters column on the colour shelf', () => {
    const result = {
      columns: [
        { key: 'c0', name: 'SUM(Sales)', field: 'Sales', shelf: 'columns', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
        { key: 'c1', name: 'SUM(Profit)', field: 'Profit', shelf: 'rows', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
      ],
      rows: [[1, 1], [2, 2], [100, 90], [101, 99]],
      measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
    } as unknown as QueryResult;
    const out = applyCluster(result, 2);
    expect(out.columns.at(-1)).toMatchObject({ shelf: 'color', name: 'Clusters', discrete: true });
    expect(out.rows.map((r) => r.at(-1))).toEqual(['Cluster 1', 'Cluster 1', 'Cluster 2', 'Cluster 2']);
  });
});

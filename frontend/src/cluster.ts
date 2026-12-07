// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { Pill, QueryColumn, QueryResult, SheetSpec } from './types';

/** The name of the Clusters field Tableau puts on Colour; it exists only on the client (the engine never sees it). */
export const CLUSTER_FIELD = 'Clusters';

export function clusterPill(): Pill {
  return { field: CLUSTER_FIELD, agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null };
}

export const isClusterPill = (pill: Pill | null | undefined): boolean => pill?.field === CLUSTER_FIELD;

/** Cluster is available once the view has at least two measures (it groups the marks by their values). */
export function canCluster(sheet: SheetSpec): boolean {
  const measures = [...sheet.rows, ...sheet.columns, ...sheet.measureValues].filter(
    (pill) => pill.agg !== 'NONE' && !pill.date && !pill.tableCalc,
  );
  return measures.length >= 2;
}

export function addCluster(sheet: SheetSpec, k: number | null = null): SheetSpec {
  return { ...sheet, cluster: { k }, marks: { ...sheet.marks, color: clusterPill() } };
}

export function removeCluster(sheet: SheetSpec): SheetSpec {
  const { cluster: _cluster, ...rest } = sheet;
  return { ...rest, marks: { ...sheet.marks, color: isClusterPill(sheet.marks.color) ? null : sheet.marks.color } };
}

/** What the engine is asked: the Clusters pill is not a field, so it is left out of the query. */
export function withoutCluster(sheet: SheetSpec): SheetSpec {
  if (!isClusterPill(sheet.marks.color)) return sheet;
  const { cluster: _cluster, ...rest } = sheet;
  return { ...rest, marks: { ...sheet.marks, color: null } };
}

function standardise(points: number[][]): number[][] {
  const dims = points[0]?.length ?? 0;
  const out = points.map((p) => p.slice());
  for (let d = 0; d < dims; d++) {
    const mean = points.reduce((a, p) => a + p[d]!, 0) / points.length;
    const sd = Math.sqrt(points.reduce((a, p) => a + (p[d]! - mean) ** 2, 0) / points.length) || 1;
    out.forEach((p, i) => (p[d] = (points[i]![d]! - mean) / sd));
  }
  return out;
}

const dist2 = (a: number[], b: number[]) => a.reduce((s, v, i) => s + (v - b[i]!) ** 2, 0);

/** k-means with a deterministic farthest-first start; returns each point's cluster index (ordered by first appearance). */
export function kmeans(raw: number[][], k: number): number[] {
  const n = raw.length;
  if (n === 0) return [];
  const kk = Math.max(1, Math.min(k, n));
  const points = standardise(raw);
  const centres: number[][] = [points[0]!.slice()];
  while (centres.length < kk) {
    let best = 0;
    let bestD = -1;
    points.forEach((p, i) => {
      const d = Math.min(...centres.map((c) => dist2(p, c)));
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    });
    centres.push(points[best]!.slice());
  }
  let labels = new Array<number>(n).fill(0);
  for (let iteration = 0; iteration < 50; iteration++) {
    const next = points.map((p) => {
      let bi = 0;
      let bd = Infinity;
      centres.forEach((c, i) => {
        const d = dist2(p, c);
        if (d < bd) {
          bd = d;
          bi = i;
        }
      });
      return bi;
    });
    const changed = next.some((l, i) => l !== labels[i]);
    labels = next;
    for (let c = 0; c < kk; c++) {
      const members = points.filter((_, i) => labels[i] === c);
      if (!members.length) continue;
      centres[c] = centres[c]!.map((_, d) => members.reduce((a, p) => a + p[d]!, 0) / members.length);
    }
    if (!changed && iteration > 0) break;
  }
  // number the clusters in order of first appearance so the labels are stable
  const order = new Map<number, number>();
  labels.forEach((l) => {
    if (!order.has(l)) order.set(l, order.size);
  });
  return labels.map((l) => order.get(l)!);
}

/**
 * Pick k like Tableau: the k (2 to 8) with the highest Calinski-Harabasz index,
 * (between-cluster spread / (k - 1)) / (within-cluster spread / (n - k)).
 * With fewer than three points there is nothing to compare, so one cluster per point at most.
 */
export function autoK(points: number[][], max = 8): number {
  const n = points.length;
  if (n < 3) return Math.max(1, n);
  const sd = standardise(points);
  const dims = sd[0]!.length;
  const overall = Array.from({ length: dims }, (_, d) => sd.reduce((a, p) => a + p[d]!, 0) / n);
  let bestK = 2;
  let best = -Infinity;
  for (let k = 2; k <= Math.min(max, n - 1); k++) {
    const labels = kmeans(points, k);
    const groups = new Map<number, number[][]>();
    labels.forEach((l, i) => groups.set(l, [...(groups.get(l) ?? []), sd[i]!]));
    if (groups.size < 2) continue;
    let within = 0;
    let between = 0;
    groups.forEach((members) => {
      const centre = Array.from({ length: dims }, (_, d) => members.reduce((a, p) => a + p[d]!, 0) / members.length);
      members.forEach((p) => (within += dist2(p, centre)));
      between += members.length * dist2(centre, overall);
    });
    const index = within === 0 ? Infinity : (between / (groups.size - 1)) / (within / (n - groups.size));
    if (index > best) {
      best = index;
      bestK = groups.size;
    }
  }
  return bestK;
}

/** Append the Clusters column (on the colour shelf) to a query result. */
export function applyCluster(result: QueryResult, k: number | null): QueryResult {
  const measures = result.columns.map((c, i) => (c.role === 'measure' ? i : -1)).filter((i) => i >= 0);
  const usable = result.rows
    .map((row, index) => ({ index, vector: measures.map((i) => row[i]) }))
    .filter((r) => r.vector.every((v) => typeof v === 'number' && Number.isFinite(v)));
  const column: QueryColumn = {
    key: 'cluster',
    name: CLUSTER_FIELD,
    field: CLUSTER_FIELD,
    shelf: 'color',
    type: 'string',
    role: 'dimension',
    discrete: true,
    agg: 'NONE',
  };
  if (!measures.length || usable.length < 2) {
    return { ...result, columns: [...result.columns, column], rows: result.rows.map((row) => [...row, null]) };
  }
  const vectors = usable.map((r) => r.vector as number[]);
  const labels = kmeans(vectors, k ?? autoK(vectors));
  const byRow = new Map(usable.map((r, i) => [r.index, `Cluster ${labels[i]! + 1}`]));
  return {
    ...result,
    columns: [...result.columns, column],
    rows: result.rows.map((row, index) => [...row, byRow.get(index) ?? null]),
  };
}

/** The dimension whose members were clustered: the first discrete, non-date dimension on the view. */
export function clusterDimension(sheet: SheetSpec): Pill | null {
  const all = [...sheet.rows, ...sheet.columns, ...(sheet.marks.detail ?? [])];
  return all.find((pill) => pill.agg === 'NONE' && pill.discrete && !pill.date && !isClusterPill(pill)) ?? null;
}

/** Cluster result as group members: { 'Cluster 1': [members of the dimension…], … }; null when there is nothing to save. */
export function clusterGroupMembers(sheet: SheetSpec, result: QueryResult): { field: string; members: Record<string, string[]> } | null {
  const dim = clusterDimension(sheet);
  if (!dim) return null;
  const dimIndex = result.columns.findIndex((c) => c.field === dim.field && c.role === 'dimension' && c.key !== 'cluster');
  const clusterIndex = result.columns.findIndex((c) => c.key === 'cluster');
  if (dimIndex < 0 || clusterIndex < 0) return null;
  const members: Record<string, string[]> = {};
  for (const row of result.rows) {
    const cluster = row[clusterIndex];
    const member = row[dimIndex];
    if (cluster == null || member == null) continue;
    const list = (members[String(cluster)] ??= []);
    if (!list.includes(String(member))) list.push(String(member));
  }
  return Object.keys(members).length ? { field: dim.field, members } : null;
}

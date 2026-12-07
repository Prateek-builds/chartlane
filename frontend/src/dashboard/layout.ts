// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { valuesByField } from '../viz/tuples';
import type { MarkTuple } from '../viz/tuples';
import type { DashAction, DashboardSpec, Filter, Zone } from '../types';

export type LayoutEdge = 'left' | 'right' | 'top' | 'bottom' | 'inside';

export interface LayoutRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ActionResult {
  filters: Record<string, Filter[]>;
  highlights: Record<string, string[]>;
  /** Highlight by every dimension of the selected marks (two or more dimensions). */
  highlightTuples?: Record<string, MarkTuple[]>;
}

type WeightedZone = Zone & { weight?: number };

function copyZone(zone: Zone): Zone {
  return {
    ...zone,
    children: zone.children ? [...zone.children] : zone.children,
  };
}

function copyDash(dash: DashboardSpec): DashboardSpec {
  return {
    ...dash,
    size: { ...dash.size },
    zones: dash.zones.map(copyZone),
    actions: [...dash.actions],
  };
}

function availableSize(dash: DashboardSpec): { w: number; h: number } {
  return dash.size.mode === 'automatic'
    ? { w: 1200, h: 800 }
    : { w: dash.size.w, h: dash.size.h };
}

function unique(ids: string[]): string[] {
  return Array.from(new Set(ids));
}

export function ensureRoot(dash: DashboardSpec): DashboardSpec {
  const next = copyDash(dash);
  let root = next.zones.find((zone) => zone.id === 'root');

  if (!root) {
    const size = availableSize(next);
    root = {
      id: 'root',
      type: 'container',
      direction: 'vertical',
      children: [],
      x: 0,
      y: 0,
      w: size.w,
      h: size.h,
      floating: false,
    };
    next.zones.unshift(root);
  } else {
    root.type = 'container';
    root.direction = root.direction || 'vertical';
    root.children = root.children ? [...root.children] : [];
    root.floating = false;
  }

  const parented = new Set<string>();
  for (const zone of next.zones) {
    if (zone.type === 'container') {
      for (const child of zone.children ?? []) parented.add(child);
    }
  }

  const topLevel = next.zones
    .filter((zone) => zone.id !== 'root' && !zone.floating && !parented.has(zone.id))
    .map((zone) => zone.id);

  root.children = unique([
    ...(root.children ?? []).filter((id) => id !== 'root'),
    ...topLevel,
  ]);
  return next;
}

function zoneWeight(zone: Zone): number {
  const weight = (zone as WeightedZone).weight;
  return typeof weight === 'number' && Number.isFinite(weight) && weight >= 0
    ? weight
    : 1;
}

export function computeLayout(dash: DashboardSpec): Record<string, LayoutRect> {
  const normalized = ensureRoot(dash);
  const byId = new Map(normalized.zones.map((zone) => [zone.id, zone]));
  const output: Record<string, LayoutRect> = {};
  const size = availableSize(normalized);

  const place = (zone: Zone, rect: LayoutRect, ancestors: Set<string>): void => {
    output[zone.id] = { ...rect };
    if (zone.type !== 'container' || ancestors.has(zone.id)) return;

    const path = new Set(ancestors);
    path.add(zone.id);
    const children = (zone.children ?? [])
      .map((id) => byId.get(id))
      .filter((child): child is Zone => Boolean(child));
    const tiled = children.filter((child) => !child.floating);
    if (!tiled.length) return;

    const horizontal = zone.direction === 'horizontal';
    let weights = tiled.map(zoneWeight);
    let total = weights.reduce((sum, weight) => sum + weight, 0);
    if (total <= 0) {
      weights = tiled.map(() => 1);
      total = tiled.length;
    }

    let offset = horizontal ? rect.x : rect.y;
    tiled.forEach((child, index) => {
      const last = index === tiled.length - 1;
      const w = horizontal
        ? last
          ? rect.x + rect.w - offset
          : (rect.w * weights[index]) / total
        : rect.w;
      const h = horizontal
        ? rect.h
        : last
          ? rect.y + rect.h - offset
          : (rect.h * weights[index]) / total;
      const childRect = {
        x: horizontal ? offset : rect.x,
        y: horizontal ? rect.y : offset,
        w,
        h,
      };
      place(child, childRect, path);
      offset += horizontal ? w : h;
    });
  };

  const root = byId.get('root');
  if (root) place(root, { x: 0, y: 0, w: size.w, h: size.h }, new Set());

  // Floating zones do not consume tiled space and are emitted last, on top.
  for (const zone of normalized.zones) {
    if (zone.floating) {
      place(zone, { x: zone.x, y: zone.y, w: zone.w, h: zone.h }, new Set());
    }
  }
  return output;
}

function nextContainerId(zones: Zone[]): string {
  const ids = new Set(zones.map((zone) => zone.id));
  let index = 1;
  while (ids.has(`container_${index}`)) index += 1;
  return `container_${index}`;
}

function insertZone(
  dash: DashboardSpec,
  zone: Zone,
  targetId: string,
  edge: LayoutEdge,
  appendZone: boolean,
): DashboardSpec | null {
  const target = dash.zones.find((item) => item.id === targetId);
  const root = dash.zones.find((item) => item.id === 'root');
  if (!target || !root) return null;
  if (appendZone && dash.zones.some((item) => item.id === zone.id)) return null;

  const inserted = appendZone ? copyZone(zone) : zone;
  inserted.floating = false;
  const done = (extra: Zone[] = []): DashboardSpec => ({
    ...dash,
    zones: [...dash.zones, ...(appendZone ? [inserted] : []), ...extra],
  });

  if (edge === 'inside' && target.type === 'container') {
    target.children = [...(target.children ?? []), inserted.id];
    return done();
  }

  const direction =
    edge === 'left' || edge === 'right' ? 'horizontal' : 'vertical';
  const before = edge === 'left' || edge === 'top';

  if (targetId === 'root') {
    const children = [...(root.children ?? [])];
    if (!children.length) {
      root.children = [inserted.id];
      return done();
    }
    if (root.direction === direction) {
      root.children = before
        ? [inserted.id, ...children]
        : [...children, inserted.id];
      return done();
    }

    const wrapper: Zone = {
      id: nextContainerId([...dash.zones, inserted]),
      type: 'container',
      direction,
      children: before
        ? [inserted.id, ...children]
        : [...children, inserted.id],
      x: 0,
      y: 0,
      w: root.w,
      h: root.h,
      floating: false,
    };
    root.children = [wrapper.id];
    return done([wrapper]);
  }

  const parent = dash.zones.find(
    (item) =>
      item.type === 'container' && (item.children ?? []).includes(targetId),
  );
  if (!parent) return null;

  if (edge !== 'inside' && parent.direction === direction && !target.floating) {
    const siblings = [...(parent.children ?? [])];
    const index = siblings.indexOf(targetId);
    siblings.splice(before ? index : index + 1, 0, inserted.id);
    parent.children = siblings;
    return done();
  }

  const wrapper: Zone = {
    id: nextContainerId([...dash.zones, inserted]),
    type: 'container',
    direction,
    children:
      edge === 'inside' || !before
        ? [targetId, inserted.id]
        : [inserted.id, targetId],
    x: target.x,
    y: target.y,
    w: target.w,
    h: target.h,
    floating: false,
  };
  parent.children = (parent.children ?? []).map((id) =>
    id === targetId ? wrapper.id : id,
  );
  return done([wrapper]);
}

export function addZoneTiled(
  dash: DashboardSpec,
  zone: Zone,
  targetId: string,
  edge: LayoutEdge,
): DashboardSpec {
  const normalized = ensureRoot(dash);
  return insertZone(normalized, zone, targetId, edge, true) ?? normalized;
}

function collectTree(byId: Map<string, Zone>, id: string): Set<string> {
  const ids = new Set<string>();
  const visit = (current: string): void => {
    if (ids.has(current)) return;
    ids.add(current);
    const zone = byId.get(current);
    for (const child of zone?.children ?? []) visit(child);
  };
  visit(id);
  return ids;
}

function detachTree(
  dash: DashboardSpec,
  id: string,
): { rest: DashboardSpec; subtree: Zone[] } {
  const byId = new Map(dash.zones.map((zone) => [zone.id, zone]));
  const tree = collectTree(byId, id);
  const subtree = dash.zones.filter((zone) => tree.has(zone.id)).map(copyZone);
  const zones = dash.zones.filter((zone) => !tree.has(zone.id)).map(copyZone);
  for (const zone of zones) {
    if (zone.children) {
      zone.children = zone.children.filter((child) => !tree.has(child));
    }
  }
  return { rest: { ...dash, zones }, subtree };
}

function collapseContainers(dash: DashboardSpec): DashboardSpec {
  let zones = dash.zones.map(copyZone);
  let changed = true;

  while (changed) {
    changed = false;
    const ids = new Set(zones.map((zone) => zone.id));

    for (const container of zones) {
      if (
        container.id === 'root' ||
        container.type !== 'container' ||
        container.floating
      ) {
        continue;
      }

      const children = (container.children ?? []).filter((id) => ids.has(id));
      container.children = children;
      if (children.length > 1) continue;

      const parent = zones.find(
        (zone) =>
          zone.id !== container.id &&
          zone.type === 'container' &&
          (zone.children ?? []).includes(container.id),
      );

      if (children.length === 1) {
        if (parent) {
          parent.children = (parent.children ?? []).map((id) =>
            id === container.id ? children[0] : id,
          );
        } else {
          const root = zones.find((zone) => zone.id === 'root');
          if (root) {
            root.children = unique([...(root.children ?? []), children[0]]);
          }
        }
      } else if (parent) {
        parent.children = (parent.children ?? []).filter(
          (id) => id !== container.id,
        );
      }

      zones = zones.filter((zone) => zone.id !== container.id);
      changed = true;
      break;
    }
  }

  return ensureRoot({ ...dash, zones });
}

export function removeZoneTree(dash: DashboardSpec, id: string): DashboardSpec {
  const normalized = ensureRoot(dash);
  if (id === 'root' || !normalized.zones.some((zone) => zone.id === id)) {
    return normalized;
  }
  return collapseContainers(detachTree(normalized, id).rest);
}

export function moveZone(
  dash: DashboardSpec,
  id: string,
  targetId: string,
  edge: LayoutEdge,
): DashboardSpec {
  const normalized = ensureRoot(dash);
  if (id === 'root' || id === targetId) return normalized;

  const byId = new Map(normalized.zones.map((zone) => [zone.id, zone]));
  if (!byId.has(id) || !byId.has(targetId)) return normalized;
  if (collectTree(byId, id).has(targetId)) return normalized;

  const { rest, subtree } = detachTree(normalized, id);
  const moving = subtree.find((zone) => zone.id === id);
  if (!moving) return normalized;

  const working = { ...rest, zones: [...rest.zones, ...subtree] };
  const moved = insertZone(working, moving, targetId, edge, false);
  return moved ? collapseContainers(moved) : normalized;
}

function actionFilter(field: string, values: string[]): Filter {
  return {
    field: {
      field,
      agg: 'NONE',
      discrete: true,
      date: null,
      tableCalc: null,
      alias: null,
    },
    kind: 'categorical',
    context: false,
    values: [...values],
    exclude: false,
    show: false,
  };
}

export function applyAction(
  _dash: DashboardSpec,
  action: DashAction,
  selection: { sheet: string; field: string; values: string[]; tuples?: MarkTuple[] },
): ActionResult {
  const result: ActionResult = { filters: {}, highlights: {} };
  if (
    !action.source.includes(selection.sheet) ||
    (action.type !== 'filter' && action.type !== 'highlight')
  ) {
    return result;
  }

  const clearing = selection.values.length === 0;
  if (clearing && action.clear === 'keep') return result;

  const byField = selection.tuples && selection.tuples.length > 0 ? valuesByField(selection.tuples, action.fields) : null;
  for (const target of action.targets) {
    if (action.type === 'highlight') {
      result.highlights[target] = [...selection.values];
      if (selection.tuples && selection.tuples.length > 0) {
        result.highlightTuples ??= {};
        const only = action.fields ?? [];
        const kept = only.length
          ? selection.tuples
              .map((tuple) => Object.fromEntries(Object.entries(tuple).filter(([field]) => only.includes(field))))
              .filter((tuple) => Object.keys(tuple).length > 0)
          : selection.tuples;
        if (kept.length) result.highlightTuples[target] = kept;
      }
    } else if (clearing && action.clear !== 'exclude') {
      result.filters[target] = [];
    } else if (byField && Object.keys(byField).length > 0) {
      // One filter per selected dimension (Region=East AND Category=Furniture).
      result.filters[target] = Object.entries(byField).map(([field, values]) => actionFilter(field, values));
    } else {
      // On "exclude all" clear, an empty inclusion filter matches no rows.
      result.filters[target] = [actionFilter(selection.field, selection.values)];
    }
  }
  return result;
}

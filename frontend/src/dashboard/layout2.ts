// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { DashboardSize2, Zone2 } from './spec2';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type LayoutRect2 = Rect & { z: number };

const PROPORTION_SCALE = 100000;

function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : fallback;
}

function clampRange(
  value: number,
  min: number | undefined,
  max: number | undefined,
): number {
  let result = value;
  if (typeof min === 'number') result = Math.max(result, min);
  if (typeof max === 'number') result = Math.min(result, max);
  return result;
}

export function resolveSize(
  size: DashboardSize2,
  viewport: { w: number; h: number },
): { w: number; h: number } {
  if (size.mode === 'fixed') {
    return { w: size.w ?? 0, h: size.h ?? 0 };
  }

  if (size.mode === 'automatic') {
    return { w: viewport.w, h: viewport.h };
  }

  return {
    w: clampRange(viewport.w, size.minW, size.maxW),
    h: clampRange(viewport.h, size.minH, size.maxH),
  };
}

function paddingAmount(value: unknown): number {
  return Math.max(0, finiteNumber(value));
}

function insetRect(rect: Rect, padding: unknown): Rect {
  const amount = paddingAmount(padding);
  if (amount === 0) return { ...rect };

  return {
    x: Math.round(rect.x + amount),
    y: Math.round(rect.y + amount),
    w: Math.max(0, Math.round(rect.w - amount * 2)),
    h: Math.max(0, Math.round(rect.h - amount * 2)),
  };
}

function childShare(
  zone: Zone2,
  horizontal: boolean,
  distribute: boolean,
): number {
  if (distribute) return 1;

  if (
    typeof zone.weight === 'number' &&
    Number.isFinite(zone.weight) &&
    zone.weight >= 0
  ) {
    return zone.weight;
  }

  const naturalSize = horizontal ? zone.w : zone.h;
  if (
    typeof naturalSize === 'number' &&
    Number.isFinite(naturalSize) &&
    naturalSize > 0
  ) {
    return naturalSize;
  }

  return 1;
}

function floatingRect(
  zone: Zone2,
  resolvedSize: { w: number; h: number },
  automatic: boolean,
): Rect {
  const x = finiteNumber(zone.x);
  const y = finiteNumber(zone.y);
  const w = finiteNumber(zone.w);
  const h = finiteNumber(zone.h);
  const proportional =
    automatic &&
    [x, y, w, h].every((value) => value <= PROPORTION_SCALE);

  const scaleX = proportional ? resolvedSize.w / PROPORTION_SCALE : 1;
  const scaleY = proportional ? resolvedSize.h / PROPORTION_SCALE : 1;

  return {
    x: Math.round(x * scaleX),
    y: Math.round(y * scaleY),
    w: Math.max(0, Math.round(w * scaleX)),
    h: Math.max(0, Math.round(h * scaleY)),
  };
}

export function visibleZones(
  zones: Zone2[],
  hiddenIds: Set<string>,
): Set<string> {
  const byId = new Map<string, Zone2>();
  for (const zone of zones) byId.set(zone.id, zone);

  // Propagate explicitly hidden zones down through all descendants. Using a
  // work queue and a visited set also makes cyclic and multiply-parented
  // zone graphs safe.
  const hidden = new Set<string>();
  for (const zone of zones) {
    if (zone.visible === false || hiddenIds.has(zone.id)) {
      hidden.add(zone.id);
    }
  }

  const queue = Array.from(hidden);
  for (let index = 0; index < queue.length; index += 1) {
    const zone = byId.get(queue[index]);
    if (!zone || zone.type !== 'container') continue;

    for (const childId of zone.children ?? []) {
      if (!byId.has(childId) || hidden.has(childId)) continue;
      hidden.add(childId);
      queue.push(childId);
    }
  }

  return new Set(
    zones.filter((zone) => !hidden.has(zone.id)).map((zone) => zone.id),
  );
}

export function toggleHidden(hidden: Set<string>, id: string): Set<string> {
  const next = new Set(hidden);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  return next;
}

export function computeLayout2(
  dash: { root?: string; zones: Zone2[]; size: DashboardSize2 },
  viewport: { w: number; h: number },
): Record<string, LayoutRect2> {
  const byId = new Map<string, Zone2>();
  for (const zone of dash.zones) byId.set(zone.id, zone);

  const visible = visibleZones(dash.zones, new Set<string>());
  const output: Record<string, LayoutRect2> = {};
  const resolvedSize = resolveSize(dash.size, viewport);
  const dashboardRect: Rect = {
    x: 0,
    y: 0,
    w: Math.max(0, Math.round(finiteNumber(resolvedSize.w))),
    h: Math.max(0, Math.round(finiteNumber(resolvedSize.h))),
  };

  const place = (
    zone: Zone2,
    slot: Rect,
    depth: number,
    ancestors: Set<string>,
    zOverride?: number,
  ): void => {
    if (!visible.has(zone.id) || ancestors.has(zone.id)) return;

    const rect = insetRect(slot, zone.padding?.outer);
    output[zone.id] = { ...rect, z: zOverride ?? depth };

    if (zone.type !== 'container') return;

    const path = new Set(ancestors);
    path.add(zone.id);
    const childArea = insetRect(rect, zone.padding?.inner);
    const horizontal = zone.direction === 'horizontal';
    const tiled: Zone2[] = [];
    const seenChildren = new Set<string>();

    for (const childId of zone.children ?? []) {
      if (seenChildren.has(childId)) continue;
      seenChildren.add(childId);

      const child = byId.get(childId);
      if (
        !child ||
        child.floating ||
        !visible.has(child.id) ||
        path.has(child.id)
      ) {
        continue;
      }
      tiled.push(child);
    }

    if (tiled.length === 0) return;

    let shares = tiled.map((child) =>
      childShare(child, horizontal, zone.distribute === true),
    );
    let totalShare = shares.reduce((sum, share) => sum + share, 0);
    if (!Number.isFinite(totalShare) || totalShare <= 0) {
      shares = tiled.map(() => 1);
      totalShare = tiled.length;
    }

    const available = horizontal ? childArea.w : childArea.h;
    const start = horizontal ? childArea.x : childArea.y;
    const end = start + available;
    let offset = start;

    tiled.forEach((child, index) => {
      const last = index === tiled.length - 1;
      const remaining = Math.max(0, end - offset);
      const rawAmount = (available * shares[index]) / totalShare;
      const amount = last
        ? remaining
        : Math.min(remaining, Math.max(0, Math.round(rawAmount)));

      const childSlot: Rect = horizontal
        ? {
            x: offset,
            y: childArea.y,
            w: amount,
            h: childArea.h,
          }
        : {
            x: childArea.x,
            y: offset,
            w: childArea.w,
            h: amount,
          };

      place(child, childSlot, depth + 1, path);
      offset += amount;
    });
  };

  const requestedRoot = dash.root ? byId.get(dash.root) : undefined;
  const root =
    requestedRoot ??
    byId.get('root') ??
    dash.zones.find((zone) => zone.type === 'container');

  if (root) {
    place(root, dashboardRect, 0, new Set<string>());
  }

  let floatingOrder = 0;
  for (const zone of dash.zones) {
    if (!zone.floating || !visible.has(zone.id)) continue;

    const rect = floatingRect(
      zone,
      resolvedSize,
      dash.size.mode === 'automatic',
    );
    place(zone, rect, 0, new Set<string>(), 1000 + floatingOrder + 1000 * (zone.order ?? 0));
    floatingOrder += 1;
  }

  return output;
}

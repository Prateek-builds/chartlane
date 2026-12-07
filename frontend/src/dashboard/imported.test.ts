// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import data from './fixtures/overview.json';
import { resolveDeviceLayout } from './devices';
import { computeLayout2, visibleZones } from './layout2';
import type { LayoutRect2 } from './layout2';
import type { DashboardSpec2, Zone2 } from './spec2';

const dash = data as unknown as DashboardSpec2;
const viewport = { w: 1200, h: 800 };
const zonesById = new Map<string, Zone2>(
  dash.zones.map((zone) => [zone.id, zone]),
);

function requiredZone(id: string): Zone2 {
  const zone = zonesById.get(id);
  if (!zone) throw new Error(`Fixture zone ${id} is missing`);
  return zone;
}

function requiredRect(
  rects: Record<string, LayoutRect2>,
  id: string,
): LayoutRect2 {
  const rect = rects[id];
  if (!rect) throw new Error(`Layout rect ${id} is missing`);
  return rect;
}

function tiledChildren(container: Zone2): Zone2[] {
  return (container.children ?? [])
    .map((id) => zonesById.get(id))
    .filter((zone): zone is Zone2 => Boolean(zone && !zone.floating));
}

function tiledLeaves(container: Zone2): Zone2[] {
  const leaves: Zone2[] = [];

  for (const child of tiledChildren(container)) {
    if (child.type === 'container') {
      leaves.push(...tiledLeaves(child));
    } else {
      leaves.push(child);
    }
  }

  return leaves;
}

function rectsOverlap(a: LayoutRect2, b: LayoutRect2): boolean {
  const overlapW = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const overlapH = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return overlapW > 0 && overlapH > 0;
}

describe('imported overview dashboard layout', () => {
  it('keeps tiled zones inside the root and prevents sibling overlap', () => {
    const rects = computeLayout2(dash, viewport);
    const root = requiredRect(rects, '4');

    for (const zone of dash.zones) {
      if (zone.floating) continue;

      const rect = requiredRect(rects, zone.id);
      expect(rect.x).toBeGreaterThanOrEqual(root.x);
      expect(rect.y).toBeGreaterThanOrEqual(root.y);
      expect(rect.x + rect.w).toBeLessThanOrEqual(root.x + root.w);
      expect(rect.y + rect.h).toBeLessThanOrEqual(root.y + root.h);
    }

    for (const container of dash.zones) {
      if (container.type !== 'container') continue;

      const siblings = tiledChildren(container);
      for (let left = 0; left < siblings.length; left += 1) {
        for (let right = left + 1; right < siblings.length; right += 1) {
          const a = requiredRect(rects, siblings[left].id);
          const b = requiredRect(rects, siblings[right].id);
          expect(rectsOverlap(a, b)).toBe(false);
        }
      }
    }
  });

  it('covers the viewport with root 4 and fully tiles container 5', () => {
    const rects = computeLayout2(dash, viewport);
    const root = requiredRect(rects, '4');
    const container = requiredRect(rects, '5');

    expect(root).toMatchObject({ x: 0, y: 0, w: 1200, h: 800 });
    expect(container).toMatchObject({ x: 0, y: 0, w: 1200, h: 800 });

    const leaves = tiledLeaves(requiredZone('5'));
    expect(leaves.map((zone) => zone.id)).toEqual([
      '14',
      '7',
      '8',
      '10',
      '11',
      '12',
      '13',
    ]);

    const leafArea = leaves.reduce((sum, zone) => {
      const rect = requiredRect(rects, zone.id);
      return sum + rect.w * rect.h;
    }, 0);
    const containerArea = container.w * container.h;

    expect(Math.abs(leafArea - containerArea)).toBeLessThanOrEqual(1);
  });

  it('preserves floating zone geometry and stacking order', () => {
    const rects = computeLayout2(dash, viewport);

    for (const id of ['15', '16', '17', '18']) {
      const zone = requiredZone(id);
      const rect = requiredRect(rects, id);

      expect(rect).toMatchObject({
        x: zone.x,
        y: zone.y,
        w: zone.w,
        h: zone.h,
      });
      expect(rect.z).toBeGreaterThanOrEqual(1000);
    }
  });

  it('uses the saved phone layout within a 390px viewport', () => {
    const savedPhone = dash.deviceLayouts?.find(
      (layout) => layout.device === 'phone',
    );
    const phone = resolveDeviceLayout(dash, 'phone');

    // Returning the saved object verbatim distinguishes it from an automatic
    // fallback, which would have a generated phone root.
    expect(phone).toBe(savedPhone);
    expect(phone.root).toBe('30');

    const phoneRects = computeLayout2(
      {
        zones: phone.zones,
        size: phone.size ?? dash.size,
        ...(phone.root === undefined ? {} : { root: phone.root }),
      },
      { w: 390, h: 844 },
    );

    expect(requiredRect(phoneRects, '30')).toMatchObject({
      x: 0,
      y: 0,
      w: 390,
      h: 844,
    });

    for (const rect of Object.values(phoneRects)) {
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.w).toBeLessThanOrEqual(390);
      expect(rect.x + rect.w).toBeLessThanOrEqual(390);
    }
  });

  it('generates the tablet fallback without modifying the default layout', () => {
    const tablet = resolveDeviceLayout(dash, 'tablet');

    expect(tablet.device).toBe('tablet');
    expect(tablet.root).toBe('tablet-root');
    expect(tablet.size).toBeUndefined();
    expect(tablet.zones[0]).toMatchObject({
      id: 'tablet-root',
      type: 'container',
      direction: 'horizontal',
      floating: false,
      children: ['5', '15', '16', '17', '18'],
    });
    expect(tablet.zones.slice(1)).toEqual(
      dash.zones.filter((zone) => zone.id !== '4'),
    );

    expect(dash.root).toBe('4');
    expect(requiredZone('4').children).toEqual(['5', '15', '16', '17', '18']);
  });

  it('grows zone 8 to the full container width when zone 7 is hidden', () => {
    const visible = visibleZones(dash.zones, new Set(['7']));
    expect(visible.has('7')).toBe(false);
    expect(visible.has('8')).toBe(true);

    const zones = dash.zones.map((zone) =>
      visible.has(zone.id) ? zone : { ...zone, visible: false },
    );
    const rects = computeLayout2({ ...dash, zones }, viewport);

    expect(rects['7']).toBeUndefined();
    const container = requiredRect(rects, '6');
    const grown = requiredRect(rects, '8');

    expect(grown.x).toBe(container.x);
    expect(grown.w).toBe(container.w);
  });
});

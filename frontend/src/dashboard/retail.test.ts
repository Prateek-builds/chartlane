// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import executiveWorkbook from './fixtures/executive-overview.json';
import trendsWorkbook from './fixtures/trends-and-forecast.json';
import { paramEffects } from './actions3';
import { resolveDeviceLayout } from './devices';
import { computeLayout2 } from './layout2';
import type { LayoutRect2 } from './layout2';
import type { DashboardSpec2 } from './spec2';

const executiveDashboard = Object.values(
  executiveWorkbook.dashboards,
)[0] as unknown as DashboardSpec2;

const trendsDashboard = Object.values(
  trendsWorkbook.dashboards,
)[0] as unknown as DashboardSpec2;

function requiredRect(
  rects: Record<string, LayoutRect2>,
  id: string,
): LayoutRect2 {
  const rect = rects[id];
  if (!rect) throw new Error(`Layout rect ${id} is missing`);
  return rect;
}

function highlightCategoryAction() {
  const action = trendsDashboard.actions.find(
    (candidate) =>
      candidate.type === 'parameter' &&
      candidate.param === 'Highlight Category' &&
      candidate.source.includes('Year over Year'),
  );

  if (!action) {
    throw new Error('Highlight Category parameter action is missing');
  }

  return action;
}

describe('Retail executive overview layouts', () => {
  it('uses the saved phone layout and keeps every sheet within 375x812', () => {
    const savedPhone = executiveDashboard.deviceLayouts?.find(
      (layout) => layout.device === 'phone',
    );

    expect(savedPhone).toBeDefined();
    if (!savedPhone) throw new Error('Saved phone layout is missing');

    const layout = resolveDeviceLayout(executiveDashboard, 'phone');
    expect(layout).toBe(savedPhone);

    const root = layout.root;
    const size = layout.size;
    if (size === undefined) {
      throw new Error('Saved phone layout must define its size');
    }

    expect(size).toMatchObject({ mode: 'fixed', w: 375, h: 812 });

    const rects = computeLayout2(
      { ...(root === undefined ? {} : { root }), zones: layout.zones, size },
      { w: 375, h: 812 },
    );
    const sheetZones = layout.zones.filter((zone) => zone.type === 'sheet');

    expect(sheetZones.length).toBeGreaterThan(0);

    let maxSheetBottom = 0;
    for (const zone of sheetZones) {
      const rect = requiredRect(rects, zone.id);

      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.w).toBeLessThanOrEqual(375);
      maxSheetBottom = Math.max(maxSheetBottom, rect.y + rect.h);
    }

    expect(maxSheetBottom).toBeLessThanOrEqual(812);
  });

  it('keeps every non-floating desktop leaf inside 1200x900', () => {
    const rects = computeLayout2(executiveDashboard, { w: 1200, h: 900 });
    const leaves = executiveDashboard.zones.filter(
      (zone) => zone.type !== 'container' && zone.floating !== true,
    );

    expect(leaves.length).toBeGreaterThan(0);

    for (const zone of leaves) {
      const rect = requiredRect(rects, zone.id);

      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.w).toBeLessThanOrEqual(1200);
      expect(rect.y + rect.h).toBeLessThanOrEqual(900);
    }
  });
});

describe('Retail trends and forecast parameter actions', () => {
  it('maps a Category selection to Highlight Category', () => {
    const action = highlightCategoryAction();

    expect(action.on).toBe('select');
    expect(action.fields).toContain('Category');
    expect(
      paramEffects(trendsDashboard, {
        sheet: 'Year over Year',
        field: 'Category',
        values: ['Furniture'],
      }),
    ).toEqual([{ param: 'Highlight Category', value: 'Furniture' }]);
  });

  it('ignores a source field that is not listed in action.fields', () => {
    const action = highlightCategoryAction();

    expect(action.fields).not.toContain('Order Date');
    expect(
      paramEffects(trendsDashboard, {
        sheet: 'Year over Year',
        field: 'Order Date',
        values: ['Furniture'],
      }),
    ).toEqual([]);
  });

  it('clears an empty selection according to the fixture action clear mode', () => {
    const action = highlightCategoryAction();
    const clearsOnEmpty =
      action.clear === 'show_all' ||
      action.clear === null ||
      action.clear === undefined;

    const effects = paramEffects(trendsDashboard, {
      sheet: 'Year over Year',
      field: 'Category',
      values: [],
    });

    if (clearsOnEmpty) {
      expect(effects).toEqual([
        { param: 'Highlight Category', value: null },
      ]);
    } else {
      expect(effects).toEqual([]);
    }
  });
});

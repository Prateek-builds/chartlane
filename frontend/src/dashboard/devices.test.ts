// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import type {
  DashboardSpec2,
  DeviceLayout,
  Zone2,
} from './spec2';
import {
  asDeviceDashboard,
  autoDeviceLayout,
  resolveDeviceLayout,
  upsertDeviceLayout,
} from './devices';

function container(
  id: string,
  direction: 'vertical' | 'horizontal',
  children: string[] = [],
): Zone2 {
  return {
    id,
    type: 'container',
    direction,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    floating: false,
    children,
  };
}

function viz(id: string): Zone2 {
  return {
    id,
    type: 'sheet',
    sheet: id,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    floating: false,
  };
}

function leaf(id: string, type: Zone2['type']): Zone2 {
  return {
    id,
    type,
    x: 12,
    y: 24,
    w: 100,
    h: 100,
    floating: false,
  };
}

function expectedPhoneZone(source: Zone2, h = 280): Zone2 {
  return {
    ...source,
    x: 0,
    y: 0,
    w: 390,
    h,
  };
}

function dashboard(
  zones: Zone2[],
  overrides: Partial<DashboardSpec2> = {},
): DashboardSpec2 {
  return {
    root: 'root',
    size: {
      mode: 'fixed',
      w: 1000,
      h: 700,
    },
    zones,
    actions: [],
    ...overrides,
  } as DashboardSpec2;
}

describe('automatic device layouts', () => {
  it('stacks the base root children in a phone flow container', () => {
    const baseRoot = container('root', 'horizontal', ['sales', 'profit']);
    const sales = viz('sales');
    const profit = viz('profit');
    const spec = dashboard([baseRoot, sales, profit]);

    const layout = autoDeviceLayout(spec, 'phone');

    expect(layout.device).toBe('phone');
    expect(layout.root).toBe('phone-root');
    expect(layout.zones[0]).toEqual({
      id: 'phone-root',
      type: 'container',
      direction: 'vertical',
      x: 0,
      y: 0,
      w: 0,
      h: 0,
      floating: false,
      children: ['sales', 'profit'],
    });
    expect(layout.zones.slice(1)).toEqual([
      expectedPhoneZone(sales),
      expectedPhoneZone(profit),
    ]);

    expect(spec.root).toBe('root');
    expect(spec.zones).toEqual([baseRoot, sales, profit]);
    expect(baseRoot.children).toEqual(['sales', 'profit']);
  });

  it('uses a horizontal flow container for an automatic tablet layout', () => {
    const spec = dashboard([
      container('root', 'vertical', ['sales']),
      viz('sales'),
    ]);

    const layout = autoDeviceLayout(spec, 'tablet');

    expect(layout.zones[0]).toMatchObject({
      id: 'tablet-root',
      type: 'container',
      direction: 'horizontal',
      x: 0,
      y: 0,
      w: 0,
      h: 0,
      floating: false,
      children: ['sales'],
    });
  });

  it('discovers unreferenced top-level zones when the dashboard has no root', () => {
    const sales = viz('sales');
    const profit = viz('profit');
    const spec = dashboard([sales, profit], { root: undefined });

    const layout = autoDeviceLayout(spec, 'phone');

    expect(layout.zones[0]?.children).toEqual(['sales', 'profit']);
    expect(layout.zones.slice(1)).toEqual([
      expectedPhoneZone(sales),
      expectedPhoneZone(profit),
    ]);
  });

  it('avoids collisions with existing zone ids', () => {
    const spec = dashboard(
      [viz('phone-root'), viz('sales')],
      { root: undefined },
    );

    const layout = autoDeviceLayout(spec, 'phone');

    expect(layout.root).toBe('phone-root-2');
    expect(layout.zones[0]?.id).toBe('phone-root-2');
  });

  it('assigns explicit phone heights to every leaf type without mutating inputs', () => {
    const baseRoot = container('root', 'vertical', [
      'sales',
      'region-filter',
      'parameter',
      'legend',
      'text',
      'button',
      'download',
      'image',
      'web',
      'extension',
      'unsupported',
      'blank',
    ]);
    const sourceZones: Zone2[] = [
      baseRoot,
      { ...viz('sales'), x: 12, y: 24 },
      leaf('region-filter', 'filter'),
      leaf('parameter', 'parameter'),
      leaf('legend', 'legend'),
      leaf('text', 'text'),
      leaf('button', 'button'),
      leaf('download', 'download'),
      leaf('image', 'image'),
      leaf('web', 'web'),
      leaf('extension', 'extension'),
      leaf('unsupported', 'unsupported'),
      leaf('blank', 'blank'),
    ];
    const spec = dashboard(sourceZones);
    const before = JSON.stringify(spec);
    const sheetNames: string[] = [];

    const layout = autoDeviceLayout(spec, 'phone', (sheetName) => {
      sheetNames.push(sheetName);
      return sheetName === 'sales' ? 333 : 280;
    });

    const expectedHeights: Record<string, number> = {
      sales: 333,
      'region-filter': 64,
      parameter: 64,
      legend: 64,
      text: 56,
      button: 56,
      download: 56,
      image: 200,
      web: 200,
      extension: 200,
      unsupported: 200,
      blank: 24,
    };
    const leaves = layout.zones.slice(1);

    expect(leaves).toHaveLength(12);
    expect(sheetNames).toEqual(['sales']);

    for (const zone of leaves) {
      expect(zone).toMatchObject({
        x: 0,
        y: 0,
        w: 390,
        h: expectedHeights[zone.id],
      });

      const source = sourceZones.find((item) => item.id === zone.id);
      expect(source).toBeDefined();
      expect(zone).not.toBe(source);
    }

    expect(JSON.stringify(spec)).toBe(before);
  });

  it('puts filters and parameters first while preserving reading order', () => {
    const baseRoot = container('root', 'vertical', ['top', 'bottom']);
    const top = container('top', 'horizontal', [
      'sales',
      'region-filter',
      'notes',
    ]);
    const bottom = container('bottom', 'horizontal', [
      'parameter',
      'category-filter',
      'profit',
    ]);
    const spec = dashboard([
      baseRoot,
      top,
      bottom,
      viz('sales'),
      leaf('region-filter', 'filter'),
      leaf('notes', 'text'),
      leaf('parameter', 'parameter'),
      leaf('category-filter', 'filter'),
      viz('profit'),
    ]);

    const layout = autoDeviceLayout(spec, 'phone');
    const expectedOrder = [
      'region-filter',
      'parameter',
      'category-filter',
      'sales',
      'notes',
      'profit',
    ];

    expect(layout.zones[0]?.children).toEqual(expectedOrder);
    expect(layout.zones.slice(1).map((zone) => zone.id)).toEqual(expectedOrder);
  });

  it('sets the phone size to the sum of its visible leaf heights', () => {
    const spec = dashboard([
      container('root', 'vertical', [
        'sales',
        'status',
        'blank',
        'profit',
        'hidden',
      ]),
      viz('sales'),
      leaf('status', 'legend'),
      leaf('blank', 'blank'),
      viz('profit'),
      { ...viz('hidden'), visible: false },
    ]);

    const layout = autoDeviceLayout(
      spec,
      'phone',
      (sheetName) => sheetName === 'sales' ? 300 : 420,
    );

    expect(layout.zones[0]?.children).toEqual([
      'sales',
      'status',
      'blank',
      'profit',
    ]);
    expect(layout.size).toEqual({
      mode: 'fixed',
      w: 390,
      h: 300 + 64 + 24 + 420,
    });
  });
});

describe('resolving device layouts', () => {
  it('returns an explicitly saved layout without replacing it', () => {
    const explicit: DeviceLayout = {
      device: 'phone',
      root: 'custom-root',
      zones: [container('custom-root', 'vertical')],
      size: {
        mode: 'fixed',
        w: 320,
        h: 480,
      },
    };
    const spec = dashboard([], { deviceLayouts: [explicit] });

    expect(resolveDeviceLayout(spec, 'phone')).toBe(explicit);
  });

  it('uses the base dashboard for an unspecified desktop layout', () => {
    const root = container('root', 'vertical', ['sales']);
    const spec = dashboard([root, viz('sales')]);

    expect(resolveDeviceLayout(spec, 'desktop')).toEqual({
      device: 'desktop',
      root: 'root',
      zones: spec.zones,
      size: spec.size,
    });
  });
});

describe('updating and projecting device layouts', () => {
  it('inserts and replaces layouts immutably without reordering them', () => {
    const spec = dashboard([]);
    const phone: DeviceLayout = {
      device: 'phone',
      root: 'phone-custom',
      zones: [container('phone-custom', 'vertical')],
    };
    const tablet: DeviceLayout = {
      device: 'tablet',
      root: 'tablet-custom',
      zones: [container('tablet-custom', 'horizontal')],
    };

    const withPhone = upsertDeviceLayout(spec, phone);
    const withBoth = upsertDeviceLayout(withPhone, tablet);
    const replacement: DeviceLayout = {
      ...phone,
      zones: [container('phone-custom', 'vertical', ['sales']), viz('sales')],
    };
    const replaced = upsertDeviceLayout(withBoth, replacement);

    expect(spec.deviceLayouts).toBeUndefined();
    expect(withPhone.deviceLayouts).toEqual([phone]);
    expect(withBoth.deviceLayouts).toEqual([phone, tablet]);
    expect(replaced.deviceLayouts).toEqual([replacement, tablet]);
    expect(withBoth.deviceLayouts?.[0]).toBe(phone);
  });

  it('projects the selected layout while leaving the source dashboard intact', () => {
    const phone: DeviceLayout = {
      device: 'phone',
      root: 'phone-custom',
      zones: [container('phone-custom', 'vertical')],
      size: {
        mode: 'fixed',
        w: 360,
        h: 640,
      },
    };
    const spec = upsertDeviceLayout(dashboard([]), phone);

    const projected = asDeviceDashboard(spec, 'phone');

    expect(projected.root).toBe('phone-custom');
    expect(projected.zones).toBe(phone.zones);
    expect(projected.size).toEqual(phone.size);
    expect(spec.root).toBe('root');
    expect(spec.zones).toEqual([]);
  });
});

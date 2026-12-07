// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type {
  DashboardSpec2,
  DeviceLayout,
  DeviceName,
  Zone2,
} from './spec2';

export type ContainerDirection = 'vertical' | 'horizontal';

const PHONE_WIDTH = 390;

function flowContainer(
  id: string,
  direction: ContainerDirection,
  children: string[],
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

function desktopLayout(spec: DashboardSpec2): DeviceLayout {
  const layout: DeviceLayout = {
    device: 'desktop',
    zones: spec.zones,
    size: spec.size,
  };

  if (spec.root !== undefined) {
    layout.root = spec.root;
  }

  return layout;
}

function availableRootId(spec: DashboardSpec2, device: DeviceName): string {
  const base = `${device}-root`;
  const ids = new Set(spec.zones.map((zone) => zone.id));

  if (!ids.has(base)) {
    return base;
  }

  let suffix = 2;
  while (ids.has(`${base}-${suffix}`)) {
    suffix += 1;
  }

  return `${base}-${suffix}`;
}

function topLevelZoneIds(
  spec: DashboardSpec2,
  baseRoot: Zone2 | undefined,
): string[] {
  const baseChildren = baseRoot?.children;
  if (baseChildren !== undefined && baseChildren !== null) {
    return [...baseChildren];
  }

  const referenced = new Set<string>();
  for (const zone of spec.zones) {
    for (const child of zone.children ?? []) {
      referenced.add(child);
    }
  }

  return spec.zones
    .filter((zone) => zone.id !== spec.root && !referenced.has(zone.id))
    .map((zone) => zone.id);
}

function phoneLeafHeight(
  zone: Zone2,
  sheetMinHeight: (sheetName: string) => number,
): number {
  switch (zone.type) {
    case 'sheet':
      return sheetMinHeight(zone.sheet ?? '');
    case 'filter':
    case 'parameter':
    case 'legend':
      return 64;
    case 'text':
    case 'button':
    case 'download':
      return 56;
    case 'blank':
      return 24;
    case 'image':
    case 'web':
    case 'extension':
    default:
      return 200;
  }
}

function isPhoneControl(zone: Zone2): boolean {
  return zone.type === 'filter' || zone.type === 'parameter';
}

function phoneLayout(
  spec: DashboardSpec2,
  sheetMinHeight: (sheetName: string) => number,
): DeviceLayout {
  const rootId = availableRootId(spec, 'phone');
  const zonesById = new Map<string, Zone2>();
  const referenced = new Set<string>();

  for (const zone of spec.zones) {
    zonesById.set(zone.id, zone);
    for (const child of zone.children ?? []) {
      referenced.add(child);
    }
  }

  const tiledLeaves: Zone2[] = [];
  const floatingLeaves: Zone2[] = [];
  const visited = new Set<string>();

  const visit = (
    id: string,
    hiddenAncestor: boolean,
    floatingAncestor: boolean,
  ): void => {
    if (visited.has(id)) {
      return;
    }

    const zone = zonesById.get(id);
    if (zone === undefined) {
      return;
    }

    visited.add(id);

    const hidden = hiddenAncestor || zone.visible === false;
    const floating = floatingAncestor || zone.floating === true;

    if (zone.type === 'container') {
      for (const child of zone.children ?? []) {
        visit(child, hidden, floating);
      }
      return;
    }

    if (hidden) {
      return;
    }

    const leaf: Zone2 = {
      ...zone,
      x: 0,
      y: 0,
      w: PHONE_WIDTH,
      h: phoneLeafHeight(zone, sheetMinHeight),
    };

    if (floating) {
      floatingLeaves.push({
        ...leaf,
        floating: false,
      });
    } else {
      tiledLeaves.push(leaf);
    }
  };

  const baseRoot = spec.root === undefined
    ? undefined
    : zonesById.get(spec.root);

  if (baseRoot !== undefined) {
    visit(baseRoot.id, false, false);
  }

  // Floating zones need not be children of the base root. Visit every remaining
  // top-level zone so all visible leaves are represented exactly once.
  for (const zone of spec.zones) {
    if (!referenced.has(zone.id)) {
      visit(zone.id, false, false);
    }
  }

  const controls: Zone2[] = [];
  const otherLeaves: Zone2[] = [];

  // Stable partitioning keeps controls in reading order and preserves the
  // reading order of all remaining tiles, followed by floating leaves.
  for (const leaf of [...tiledLeaves, ...floatingLeaves]) {
    if (isPhoneControl(leaf)) {
      controls.push(leaf);
    } else {
      otherLeaves.push(leaf);
    }
  }

  const leaves = [...controls, ...otherLeaves];
  const root = flowContainer(
    rootId,
    'vertical',
    leaves.map((zone) => zone.id),
  );

  return {
    device: 'phone',
    root: rootId,
    zones: [root, ...leaves],
    size: {
      mode: 'fixed',
      w: PHONE_WIDTH,
      h: leaves.reduce((total, zone) => total + (zone.h ?? 0), 0),
    },
  };
}

/**
 * Creates the automatic layout for a device without modifying the dashboard or
 * reusing its base root container. Phone layouts flatten visible leaf zones
 * into a vertical flow sized to their content; tablet layouts arrange
 * top-level zones horizontally.
 */
export function autoDeviceLayout(
  spec: DashboardSpec2,
  device: DeviceName,
  sheetMinHeight: (sheetName: string) => number = () => 280,
): DeviceLayout {
  if (device === 'desktop') {
    return desktopLayout(spec);
  }

  if (device === 'phone') {
    return phoneLayout(spec, sheetMinHeight);
  }

  const baseRoot = spec.root === undefined
    ? undefined
    : spec.zones.find((zone) => zone.id === spec.root);
  const rootId = availableRootId(spec, device);
  const root = flowContainer(
    rootId,
    'horizontal',
    topLevelZoneIds(spec, baseRoot),
  );
  const zones = baseRoot === undefined
    ? spec.zones
    : spec.zones.filter((zone) => zone.id !== baseRoot.id);

  return {
    device,
    root: rootId,
    zones: [root, ...zones],
  };
}

/** Returns an explicitly saved layout, or the appropriate automatic fallback. */
export function resolveDeviceLayout(
  spec: DashboardSpec2,
  device: DeviceName,
): DeviceLayout {
  return spec.deviceLayouts?.find((layout) => layout.device === device)
    ?? autoDeviceLayout(spec, device);
}

/** Immutably inserts or replaces a device layout while retaining layout order. */
export function upsertDeviceLayout(
  spec: DashboardSpec2,
  layout: DeviceLayout,
): DashboardSpec2 {
  const layouts = [...(spec.deviceLayouts ?? [])];
  const index = layouts.findIndex((item) => item.device === layout.device);

  if (index === -1) {
    layouts.push(layout);
  } else {
    layouts[index] = layout;
  }

  return {
    ...spec,
    deviceLayouts: layouts,
  };
}

/** Projects a dashboard through the selected device's effective layout. */
export function asDeviceDashboard(
  spec: DashboardSpec2,
  device: DeviceName,
): DashboardSpec2 {
  const layout = resolveDeviceLayout(spec, device);
  const projected: DashboardSpec2 = {
    ...spec,
    size: layout.size ?? spec.size,
    zones: layout.zones,
  };

  if (layout.root === undefined) {
    delete projected.root;
  } else {
    projected.root = layout.root;
  }

  return projected;
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  computeLayout2,
  resolveSize,
  visibleZones,
} from '../../dashboard/layout2'
import {
  autoDeviceLayout,
  resolveDeviceLayout,
} from '../../dashboard/devices'
import type {
  DashboardSize2,
  DashboardSpec2,
  DeviceLayout,
  DeviceName,
  Zone2,
} from '../../dashboard/spec2'

export type PlanZone = {
  id: string
  type: string
  sheet?: string
  text?: string
  x: number
  y: number
  w: number
  h: number
  z: number
  zone: Zone2
}

export type DashboardPlan = {
  width: number
  height: number
  device: DeviceName
  zones: PlanZone[]
}

const DEFAULT_VIEWPORT_HEIGHT = 800

function selectDevice(dashboard: DashboardSpec2, width: number): DeviceName {
  if (width <= 500) return 'phone'
  if (width > 1024) return 'desktop'

  // A fixed dashboard already being rendered at its native width can retain
  // its base design. An explicitly saved tablet layout still takes precedence.
  const hasSavedTablet = dashboard.deviceLayouts?.some(
    (layout) => layout.device === 'tablet',
  ) ?? false
  const isNativeFixedSize =
    dashboard.size.mode === 'fixed' && dashboard.size.w === width

  return isNativeFixedSize && !hasSavedTablet ? 'desktop' : 'tablet'
}

function naturalStackedHeight(
  layout: DeviceLayout,
  visible: Set<string>,
): number {
  let height = 0

  for (const zone of layout.zones) {
    if (zone.type === 'container' || !visible.has(zone.id)) continue

    // These are the same natural heights used by computeLayout2 to apportion
    // a vertical flow. Supplying their sum lets each leaf retain that height
    // instead of stretching or compressing the stack to an arbitrary viewport.
    height +=
      typeof zone.h === 'number' && Number.isFinite(zone.h) && zone.h > 0
        ? zone.h
        : 1
  }

  return height
}

export function planDashboard(
  dashboard: DashboardSpec2,
  viewport: { width: number },
): DashboardPlan {
  const viewportWidth = Number.isFinite(viewport.width)
    ? Math.max(0, viewport.width)
    : 0
  const device = selectDevice(dashboard, viewportWidth)
  const hasSavedLayout = dashboard.deviceLayouts?.some(
    (layout) => layout.device === device,
  ) ?? false
  const automaticPhone = device === 'phone' && !hasSavedLayout

  const layout = automaticPhone
    ? autoDeviceLayout(dashboard, device)
    : resolveDeviceLayout(dashboard, device)
  const visible = visibleZones(layout.zones, new Set<string>())

  // The automatic phone layout is a new flow at the viewport width, rather
  // than a scaled copy of the dashboard's potentially fixed base size.
  const size: DashboardSize2 = automaticPhone
    ? { mode: 'automatic' }
    : layout.size ?? dashboard.size
  const layoutViewport = {
    w: viewportWidth,
    h: automaticPhone
      ? naturalStackedHeight(layout, visible)
      : DEFAULT_VIEWPORT_HEIGHT,
  }
  const resolved = resolveSize(size, layoutViewport)

  const rects = computeLayout2(
    {
      zones: layout.zones,
      size,
      ...(layout.root === undefined ? {} : { root: layout.root }),
    },
    { w: resolved.w, h: resolved.h },
  )

  const ordered: Array<{ order: number; planZone: PlanZone }> = []

  layout.zones.forEach((zone, order) => {
    if (zone.type === 'container' || !visible.has(zone.id)) return

    const rect = rects[zone.id]
    if (!rect) return

    const planZone: PlanZone = {
      id: zone.id,
      type: zone.type,
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      z: rect.z,
      zone,
    }

    if (typeof zone.sheet === 'string') planZone.sheet = zone.sheet
    if (typeof zone.text === 'string') planZone.text = zone.text

    ordered.push({ order, planZone })
  })

  ordered.sort(
    (left, right) =>
      left.planZone.z - right.planZone.z || left.order - right.order,
  )

  const shouldScale = resolved.w > viewportWidth && resolved.w > 0
  const scale = shouldScale ? viewportWidth / resolved.w : 1
  const scaled = (value: number): number =>
    shouldScale ? Math.round(value * scale) : value

  return {
    width: scaled(resolved.w),
    height: scaled(resolved.h),
    device,
    zones: ordered.map(({ planZone }) => ({
      ...planZone,
      x: scaled(planZone.x),
      y: scaled(planZone.y),
      w: scaled(planZone.w),
      h: scaled(planZone.h),
    })),
  }
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* Reference test.
 * Found on main 145c02d: the Server viewer (RenderPage.tsx, used by the view page, PNG/PDF exports, subscriptions and
 * thumbnails) draws a published dashboard as its sheets stacked in one column, ignoring layout, filter and parameter
 * zones, device layouts and actions; M12's layout engine runs only in the editor's Preview.
 * New pure module frontend/src/server/render/dashboardPlan.ts built on dashboard/layout2 + dashboard/devices:
 *   planDashboard(dashboard: DashboardSpec2, viewport: {width: number}): {width, height, device, zones: PlanZone[]}
 *   PlanZone = {id, type, sheet?, text?, x, y, w, h}  (leaf zones only, visible ones only, in z-order)
 * Rules: device = 'phone' when viewport.width <= 500, 'tablet' when <= 1024, else 'desktop'; the saved layout of
 * that device is used, else the automatic one; a fixed-size dashboard keeps its size and the plan is scaled to
 * viewport.width (all numbers rounded to integers); zones with visible:false are left out. */
import { describe, expect, it } from 'vitest'
import { planDashboard } from './dashboardPlan'

const sheet = (id: string) => ({ id, type: 'sheet', sheet: id, x: 0, y: 0, w: 100, h: 100, floating: false })
const box = (id: string, direction: string, children: string[]) => ({ id, type: 'container', direction, x: 0, y: 0, w: 0, h: 0, floating: false, children })
const spec: any = {
  root: 'root', size: { mode: 'fixed', w: 1000, h: 700 }, actions: [],
  zones: [box('root', 'vertical', ['top', 'bottom']), box('top', 'horizontal', ['a', 'b']), box('bottom', 'horizontal', ['c', 'd']),
          sheet('a'), sheet('b'), sheet('c'), { ...sheet('d'), visible: false }],
}

describe('planDashboard', () => {
  it('lays sheets out as designed, not stacked', () => {
    const p = planDashboard(spec, { width: 1000 })
    expect(p.device).toBe('desktop')
    const by = Object.fromEntries(p.zones.map((z) => [z.id, z]))
    expect(Object.keys(by).sort()).toEqual(['a', 'b', 'c'])             // d is hidden, containers are not drawn
    expect(by.a.y).toBe(by.b.y); expect(by.b.x).toBeGreaterThan(by.a.x)  // a and b side by side
    expect(by.c.y).toBeGreaterThan(by.a.y)                                // second row below the first
    expect(p.width).toBe(1000); expect(p.height).toBe(700)
  })
  it('scales a fixed dashboard to a narrower viewport', () => {
    const p = planDashboard(spec, { width: 800 })
    expect(p.width).toBe(800); expect(p.height).toBe(560)
  })
  it('uses the automatic phone layout on a phone-sized viewport', () => {
    const p = planDashboard(spec, { width: 400 })
    expect(p.device).toBe('phone')
    const xs = new Set(p.zones.map((z) => z.x)); expect(xs.size).toBe(1)
    const ys = p.zones.map((z) => z.y); expect([...ys].sort((m, n) => m - n)).toEqual(ys)
  })
})

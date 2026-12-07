// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* Reference test.
 * Found on main 145c02d: Preview > Phone on a dashboard with no saved phone layout says 'Automatic phone layout' but
 * draws a shrunken desktop (the two rows of sheets stay side by side). autoDeviceLayout('phone') only stacks the
 * ROOT's children, so a row container [a, b] stays horizontal. Tableau's automatic phone layout flattens containers:
 * every sheet and object becomes one full-width tile in a single vertical column, in reading order (top to bottom,
 * then left to right). Floating zones are kept after the tiles; zones with visible:false stay out. */
import { describe, expect, it } from 'vitest'
import { autoDeviceLayout } from './devices'

const sheet = (id: string) => ({ id, type: 'sheet', sheet: id, x: 0, y: 0, w: 100, h: 100, floating: false })
const box = (id: string, direction: string, children: string[]) => ({ id, type: 'container', direction, x: 0, y: 0, w: 0, h: 0, floating: false, children })
const spec: any = {
  root: 'root', size: { mode: 'fixed', w: 1200, h: 800 }, actions: [],
  zones: [box('root', 'vertical', ['top', 'bottom']), box('top', 'horizontal', ['a', 'b']), box('bottom', 'horizontal', ['c', 'd', 'e']),
          sheet('a'), sheet('b'), sheet('c'), sheet('d'), { ...sheet('e'), visible: false }],
}

describe('automatic phone layout', () => {
  it('is one vertical column of leaf zones', () => {
    const l: any = autoDeviceLayout(spec, 'phone')
    const root = l.zones.find((z: any) => z.id === l.root)
    expect(root.direction).toBe('vertical')
    const leaves = root.children.map((id: string) => l.zones.find((z: any) => z.id === id))
    expect(leaves.map((z: any) => z.id)).toEqual(['a', 'b', 'c', 'd'])        // reading order, hidden 'e' left out
    expect(leaves.every((z: any) => z.type !== 'container')).toBe(true)         // no nested horizontal rows
  })
  it('does not change the desktop spec', () => {
    const before = JSON.stringify(spec); autoDeviceLayout(spec, 'phone'); expect(JSON.stringify(spec)).toBe(before)
  })
})

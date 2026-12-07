// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* Reference test.
 * Found on main 145c02d: the dashboard editor's Objects panel offers only Horizontal, Vertical, Text, Blank, Filter,
 * Parameter, Legend. The renderer already draws image, web, button, download and extension zones but a user can never
 * add one. New pure module frontend/src/dashboard/objects.ts used by the panel:
 *   OBJECT_PALETTE: [{type, label}]     newObjectZone(type, id, extra?): Zone2 (floating:false, sensible defaults) */
import { describe, expect, it } from 'vitest'
import { OBJECT_PALETTE, newObjectZone } from './objects'

describe('dashboard object palette', () => {
  it('offers every Tableau object type we render', () => {
    const types = OBJECT_PALETTE.map((o) => o.type)
    for (const t of ['text', 'image', 'web', 'button', 'download', 'extension', 'blank', 'filter', 'parameter', 'legend', 'container']) expect(types).toContain(t)
    expect(OBJECT_PALETTE.map((o) => o.label)).toEqual(expect.arrayContaining(['Image', 'Web Page', 'Navigation', 'Download', 'Extension']))
  })
  it('creates zones with defaults', () => {
    expect(newObjectZone('image', 'z9', { url: 'https://x/y.png' })).toMatchObject({ id: 'z9', type: 'image', url: 'https://x/y.png', floating: false })
    expect(newObjectZone('web', 'z8', { url: 'https://example.com' })).toMatchObject({ type: 'web', url: 'https://example.com' })
    const nav: any = newObjectZone('button', 'z7')
    expect(nav.type).toBe('button'); expect(nav.visible).not.toBe(false)
    const dl: any = newObjectZone('download', 'z6'); expect(dl.type).toBe('download')
  })
  it('a show/hide button names the zone it toggles', () => {
    const b: any = newObjectZone('button', 'z5', { toggles: 'filters-panel' })
    expect(b.toggles).toBe('filters-panel')
  })
})

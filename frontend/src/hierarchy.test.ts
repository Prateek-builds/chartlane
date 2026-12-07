// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* Reference test.
 * New module frontend/src/hierarchy.ts (pure, immutable) for Tableau's drill (+/-) on hierarchies and on dates:
 *   canDrillDown(sheet, hierarchies, shelf, index): boolean
 *   drillDown(sheet, hierarchies, shelf, index): SheetSpec
 *   drillUp(sheet, hierarchies, shelf, index): SheetSpec
 * `hierarchies` = datasource.hierarchies ([{name, levels}], Sheet Spec v0.2). `index` = position of the clicked pill.
 * Rules (Tableau): + on a pill that is level i of a hierarchy inserts level i+1 (discrete, same shelf) right after it
 * unless that level is already on the sheet; - (collapse) on level i keeps the clicked pill and removes every deeper
 * level of that hierarchy from the shelf (a pill with no deeper level on the sheet has no -); the last level has no +. Date pills: a discrete date-part pill drills year > quarter > month > day
 * (same field, mode 'part'); continuous (green) pills and non-hierarchy fields have no drill. */
import { describe, expect, it } from 'vitest'
import { canDrillDown, drillDown, drillUp } from './hierarchy'
import { emptySheet } from './types'

const pill = (field: string, extra: any = {}) => ({ field, agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null, ...extra })
const geo = [{ name: 'Geography', levels: ['Country', 'State', 'City'] }]
const names = (s: any, shelf: 'rows' | 'columns') => s[shelf].map((p: any) => p.date ? `${p.field}:${p.date.part}` : p.field)

describe('user hierarchies', () => {
  it('drill down adds the next level right after the clicked pill', () => {
    const s = emptySheet('ds'); s.rows = [pill('Country'), pill('Segment')]
    expect(canDrillDown(s, geo, 'rows', 0)).toBe(true)
    const a = drillDown(s, geo, 'rows', 0)
    expect(names(a, 'rows')).toEqual(['Country', 'State', 'Segment'])
    expect(a.rows[1].discrete).toBe(true)
    const b = drillDown(a, geo, 'rows', 1)
    expect(names(b, 'rows')).toEqual(['Country', 'State', 'City', 'Segment'])
    expect(canDrillDown(b, geo, 'rows', 2)).toBe(false)       // City is the last level
    expect(names(s, 'rows')).toEqual(['Country', 'Segment'])  // input untouched
  })
  it('does not add a level that is already on the sheet', () => {
    const s = emptySheet('ds'); s.rows = [pill('Country')]; s.columns = [pill('State')]
    expect(canDrillDown(s, geo, 'rows', 0)).toBe(false)
  })
  it('drill up removes the deeper levels', () => {
    const s = emptySheet('ds'); s.rows = [pill('Country'), pill('State'), pill('City'), pill('Segment')]
    expect(names(drillUp(s, geo, 'rows', 0), 'rows')).toEqual(['Country', 'Segment'])
    expect(names(drillUp(s, geo, 'rows', 1), 'rows')).toEqual(['Country', 'State', 'Segment'])
    expect(names(drillUp(s, geo, 'rows', 2), 'rows')).toEqual(['Country', 'State', 'City', 'Segment'])  // nothing deeper: no-op
  })
  it('a field outside any hierarchy has no drill', () => {
    const s = emptySheet('ds'); s.rows = [pill('Segment')]
    expect(canDrillDown(s, geo, 'rows', 0)).toBe(false)
    expect(drillDown(s, geo, 'rows', 0)).toEqual(s)
  })
})

describe('date hierarchy', () => {
  const d = (part: string, discrete = true) => pill('Order Date', { discrete, date: { part, mode: 'part' } })
  it('year > quarter > month > day', () => {
    let s = emptySheet('ds'); s.columns = [d('year')]
    s = drillDown(s, [], 'columns', 0); expect(names(s, 'columns')).toEqual(['Order Date:year', 'Order Date:quarter'])
    s = drillDown(s, [], 'columns', 1); expect(names(s, 'columns')).toEqual(['Order Date:year', 'Order Date:quarter', 'Order Date:month'])
    s = drillDown(s, [], 'columns', 2); expect(names(s, 'columns')).toEqual(['Order Date:year', 'Order Date:quarter', 'Order Date:month', 'Order Date:day'])
    expect(canDrillDown(s, [], 'columns', 3)).toBe(false)
    s = drillUp(s, [], 'columns', 1)
    expect(names(s, 'columns')).toEqual(['Order Date:year', 'Order Date:quarter'])
  })
  it('continuous date pills do not drill', () => {
    const s = emptySheet('ds'); s.columns = [d('month', false)]
    expect(canDrillDown(s, [], 'columns', 0)).toBe(false)
  })
})

describe('user hierarchy (Category > Sub-Category) drill', () => {
  it('expands to the next level in order and collapses again', async () => {
    const { emptySheet } = await import('./types');
    const sheet = emptySheet('ds');
    const dim = (field: string) => ({ field, agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null }) as never;
    sheet.rows = [dim('Category')];
    const hierarchies = [{ name: 'Category Hierarchy', levels: ['Category', 'Sub-Category'] }];
    const open = drillDown(sheet, hierarchies, 'rows', 0);
    expect(open.rows.map((p) => p.field)).toEqual(['Category', 'Sub-Category']);
    expect(drillUp(open, hierarchies, 'rows', 0).rows.map((p) => p.field)).toEqual(['Category']);
  });
});

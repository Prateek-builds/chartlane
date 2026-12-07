// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* Reference test.
 * New pure module frontend/src/analytics.ts behind an Analytics tab next to Data in the left pane (the engine already
 * computes referenceLines; nothing in the UI creates one on main 145c02d).
 *   REFERENCE_ITEMS: [{key, label, kind, formula}] shown in the pane, at least: Constant Line, Average Line,
 *     Median with Quartiles, Reference Band, Distribution Band
 *   addReferenceLine(sheet, item, axis, field?): SheetSpec   (immutable; new unique id r1, r2, ...)
 *   removeReferenceLine(sheet, id): SheetSpec
 * Keys follow Sheet Spec v0.2: referenceLines[{id, axis:'rows'|'columns', kind:'line'|'band'|'distribution',
 *   scope:'table'|'pane'|'cell', formula:'AVERAGE'|'MEDIAN'|'CONSTANT'|..., field: Pill|null, constant:number|null, label}] */
import { describe, expect, it } from 'vitest'
import { REFERENCE_ITEMS, addReferenceLine, removeReferenceLine } from './analytics'
import { emptySheet } from './types'

const sales = { field: 'Sales', agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null }

describe('analytics pane model', () => {
  it('offers the Tableau reference items', () => {
    const labels = REFERENCE_ITEMS.map((i) => i.label)
    for (const l of ['Constant Line', 'Average Line', 'Median with Quartiles', 'Reference Band', 'Distribution Band']) expect(labels).toContain(l)
  })
  it('adds an average line on the columns axis with the measure pill', () => {
    const s: any = emptySheet('ds')
    const avg = REFERENCE_ITEMS.find((i) => i.label === 'Average Line')!
    const a: any = addReferenceLine(s, avg, 'columns', sales)
    expect(a.referenceLines).toHaveLength(1)
    expect(a.referenceLines[0]).toMatchObject({ axis: 'columns', kind: 'line', scope: 'table', formula: 'AVERAGE', field: sales })
    expect(typeof a.referenceLines[0].id).toBe('string')
    expect(s.referenceLines ?? []).toHaveLength(0)           // input untouched
  })
  it('gives each line its own id and removes by id', () => {
    const s: any = emptySheet('ds')
    const avg = REFERENCE_ITEMS.find((i) => i.label === 'Average Line')!
    const band = REFERENCE_ITEMS.find((i) => i.label === 'Reference Band')!
    const two: any = addReferenceLine(addReferenceLine(s, avg, 'columns', sales), band, 'columns', sales)
    const ids = two.referenceLines.map((r: any) => r.id)
    expect(new Set(ids).size).toBe(2)
    expect(two.referenceLines[1].kind).toBe('band')
    const one: any = removeReferenceLine(two, ids[0])
    expect(one.referenceLines.map((r: any) => r.id)).toEqual([ids[1]])
  })
  it('a constant line carries its value', () => {
    const c = REFERENCE_ITEMS.find((i) => i.label === 'Constant Line')!
    const a: any = addReferenceLine(emptySheet('ds') as any, c, 'rows', sales)
    expect(a.referenceLines[0].formula).toBe('CONSTANT')
    expect('constant' in a.referenceLines[0]).toBe(true)
  })
})

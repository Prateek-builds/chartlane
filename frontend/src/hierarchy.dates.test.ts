// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { canDrillDown, drillDown, drillUp } from './hierarchy';
import { emptySheet } from './types';
import type { Pill, SheetSpec } from './types';

const part = (p: string): Pill =>
  ({ field: 'Order Date', agg: 'NONE', discrete: true, date: { part: p, mode: 'part' } }) as unknown as Pill;
const trunc = (p: string): Pill =>
  ({ field: 'Order Date', agg: 'NONE', discrete: false, date: { part: p, mode: 'trunc' } }) as unknown as Pill;
const sheetWith = (columns: Pill[]): SheetSpec => ({ ...emptySheet('ds'), columns });
const parts = (s: SheetSpec) => s.columns.map((p) => p.date?.part);

describe('discrete date pill drill', () => {
  it('adds the next level beside the pill: year, quarter, month, day', () => {
    let s = sheetWith([part('year')]);
    for (const next of ['quarter', 'month', 'day']) {
      expect(canDrillDown(s, [], 'columns', s.columns.length - 1)).toBe(true);
      s = drillDown(s, [], 'columns', s.columns.length - 1);
      expect(parts(s).at(-1)).toBe(next);
    }
    expect(parts(s)).toEqual(['year', 'quarter', 'month', 'day']);
    expect(canDrillDown(s, [], 'columns', 3)).toBe(false);
  });

  it('minus on a pill collapses the deeper levels', () => {
    const s = sheetWith([part('year'), part('quarter'), part('month')]);
    expect(parts(drillUp(s, [], 'columns', 0))).toEqual(['year']);
    expect(parts(drillUp(s, [], 'columns', 1))).toEqual(['year', 'quarter']);
  });

  it('minus on the deepest drilled pill removes that level', () => {
    const s = sheetWith([part('year'), part('quarter')]);
    expect(parts(drillUp(s, [], 'columns', 1))).toEqual(['year']);
  });

  it('a lone year pill cannot drill up', () => {
    const s = sheetWith([part('year')]);
    expect(drillUp(s, [], 'columns', 0)).toBe(s);
  });
});

describe('continuous date pill drill', () => {
  it('steps the level of the same pill in place', () => {
    const s = sheetWith([trunc('year')]);
    expect(canDrillDown(s, [], 'columns', 0)).toBe(true);
    const q = drillDown(s, [], 'columns', 0);
    expect(q.columns).toHaveLength(1);
    expect(q.columns[0].date).toEqual({ part: 'quarter', mode: 'trunc' });
    expect(q.columns[0].discrete).toBe(false);
    const up = drillUp(q, [], 'columns', 0);
    expect(up.columns[0].date?.part).toBe('year');
  });

  it('stops at day and at year', () => {
    expect(canDrillDown(sheetWith([trunc('day')]), [], 'columns', 0)).toBe(false);
    const s = sheetWith([trunc('year')]);
    expect(drillUp(s, [], 'columns', 0)).toBe(s);
  });
});

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { pillFor } from '../types';
import type { Field } from '../types';
import {
  cardFilterFromSelection,
  defaultFilterFor,
  describeFilter,
  setRange,
  setRelative,
  setTop,
  toggleContext,
  toggleValue,
} from './filterLogic';

const region: Field = { name: 'Region', type: 'string', role: 'dimension' };
const sales: Field = { name: 'Sales', type: 'real', role: 'measure' };
const orderDate: Field = {
  name: 'Order Date',
  type: 'date',
  role: 'dimension',
};

describe('filterLogic', () => {
  it('creates categorical defaults and toggles include/exclude selections', () => {
    const all = ['East', 'West', 'North', 'South'];
    const original = defaultFilterFor(pillFor(region), region, all);

    expect(original).toMatchObject({
      kind: 'categorical',
      context: false,
      exclude: false,
      show: true,
    });
    expect(original.values).toEqual(all);

    const two = toggleValue(toggleValue(original, 'East', all), 'West', all);
    expect(two.exclude).toBe(true);
    expect(two.values).toEqual(['East', 'West']);
    expect(describeFilter(two)).toBe('Region: 2 of 4');

    const restored = toggleValue(two, 'East', all);
    expect(restored.values).toEqual(['West']);
    expect(describeFilter(restored)).toBe('Region: 3 of 4');

    const allAgain = toggleValue(restored, 'West', all);
    expect(allAgain.exclude).toBe(false);
    expect(allAgain.values).toEqual(all);
    expect(original.values).toEqual(all);
  });

  it('creates and edits measure ranges with readable bounds', () => {
    const original = defaultFilterFor(
      pillFor(sales),
      sales,
      undefined,
      [0, 1000],
    );

    expect(original).toMatchObject({ kind: 'range', min: 0, max: 1000 });
    expect(describeFilter(original)).toBe('Sales: 0 – 1,000');

    const open = setRange(original, 250, null);
    expect(describeFilter(open)).toBe('Sales: ≥ 250');
    expect(original.min).toBe(0);
    expect(original.max).toBe(1000);
  });

  it('defaults dates to relative filters and supports explicit ranges', () => {
    const pill = pillFor(orderDate);
    const original = defaultFilterFor(pill, orderDate);

    expect(original.kind).toBe('relative_date');
    expect(describeFilter(original)).toBe('Order Date: last 7 days');

    const monthly = setRelative(original, {
      unit: 'month',
      last: 1,
      includeCurrent: false,
    });
    expect(monthly.relative).toEqual({
      unit: 'month',
      last: 1,
      includeCurrent: false,
      anchor: 'today',
    });
    expect(describeFilter(monthly)).toBe(
      'Order Date: last 1 month (excluding current)',
    );

    const ranged = defaultFilterFor(pill, orderDate, undefined, [
      '2024-01-01',
      '2024-01-31',
    ]);
    expect(ranged.kind).toBe('range');
    expect(describeFilter(ranged)).toBe(
      'Order Date: 2024-01-01 – 2024-01-31',
    );
  });

  it('sets top/bottom filters and toggles context immutably', () => {
    const base = defaultFilterFor(pillFor(region), region, ['East']);
    const top = setTop(base, 10, pillFor(sales), 'top');

    expect(top.top).toEqual({
      n: 10,
      by: pillFor(sales),
      direction: 'top',
    });
    expect(describeFilter(top)).toBe('Top 10 by SUM(Sales)');
    expect(describeFilter(setTop(top, 5, pillFor(sales), 'bottom'))).toBe(
      'Bottom 5 by SUM(Sales)',
    );

    const context = toggleContext(top);
    expect(context.context).toBe(true);
    expect(top.context).toBe(false);
  });

  it('turns non-empty dashboard selections into independent categorical filters', () => {
    const selection = {
      Region: ['East', 'West'],
      Category: [],
      Segment: ['Consumer'],
    };
    const filters = cardFilterFromSelection(selection);

    expect(filters.map((filter) => filter.field.field)).toEqual([
      'Region',
      'Segment',
    ]);
    expect(filters[0]).toMatchObject({
      kind: 'categorical',
      context: false,
      exclude: false,
      show: true,
      values: ['East', 'West'],
    });
    expect(filters[0].field).toMatchObject({ agg: 'NONE', discrete: true });

    selection.Region.push('Central');
    expect(filters[0].values).toEqual(['East', 'West']);
  });
});

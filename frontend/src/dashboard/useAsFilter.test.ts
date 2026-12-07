// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import type { DashAction2, Zone2 } from './spec2';
import { withUseAsFilter } from './useAsFilter';

function sheetZone(
  sheet?: string,
  overrides: Partial<Zone2> = {},
): Zone2 {
  return {
    type: 'sheet',
    sheet,
    ...overrides,
  } as Zone2;
}

function makeAction(
  overrides: Partial<DashAction2> = {},
): DashAction2 {
  return {
    type: 'filter',
    source: [],
    targets: [],
    on: 'select',
    ...overrides,
  } as DashAction2;
}

describe('withUseAsFilter', () => {
  it('synthesizes actions for opted-in sheets and deduplicates source and target sheets', () => {
    const existing = makeAction({
      name: 'Existing action',
      source: ['Manual'],
      targets: ['Orders'],
    });

    const result = withUseAsFilter({
      zones: [
        sheetZone('Orders', { useAsFilter: true }),
        sheetZone('Orders', { useAsFilter: true }),
        sheetZone('Customers', { useAsFilter: true }),
        sheetZone('Customers'),
        sheetZone('Products', { useAsFilter: false }),
        sheetZone('Ignored', { type: 'web' }),
      ],
      actions: [existing],
    });

    expect(result).toEqual([
      existing,
      {
        name: 'Use Orders as filter',
        type: 'filter',
        source: ['Orders'],
        targets: ['Customers', 'Products'],
        on: 'select',
        clear: 'show_all',
        fields: [],
      },
      {
        name: 'Use Customers as filter',
        type: 'filter',
        source: ['Customers'],
        targets: ['Orders', 'Products'],
        on: 'select',
        clear: 'show_all',
        fields: [],
      },
    ]);
  });

  it('ignores zones that are not visible, opted in sheet zones with a sheet name', () => {
    const result = withUseAsFilter({
      zones: [
        sheetZone('Hidden', { useAsFilter: true, visible: false }),
        sheetZone('OptedOut', { useAsFilter: false }),
        sheetZone('DefaultOff'),
        sheetZone(undefined, { useAsFilter: true }),
        sheetZone('Web', { type: 'web', useAsFilter: true }),
        sheetZone('Target'),
      ],
      actions: [],
    });

    expect(result).toEqual([]);
  });

  it('does not synthesize a duplicate for a sheet that is the sole source of a select filter action', () => {
    const existing = makeAction({
      name: 'Existing Orders filter',
      source: ['Orders'],
      targets: ['Customers'],
      on: 'select',
    });

    const result = withUseAsFilter({
      zones: [
        sheetZone('Orders', { useAsFilter: true }),
        sheetZone('Customers'),
      ],
      actions: [existing],
    });

    expect(result).toEqual([existing]);
  });

  it('does not let multi-source, non-select, or non-filter actions suppress synthesis', () => {
    const existingActions = [
      makeAction({
        source: ['Orders', 'Customers'],
        on: 'select',
      }),
      makeAction({
        source: ['Orders'],
        on: 'hover',
      }),
      makeAction({
        type: 'highlight',
        source: ['Orders'],
        on: 'select',
      }),
    ];

    for (const existing of existingActions) {
      const result = withUseAsFilter({
        zones: [
          sheetZone('Orders', { useAsFilter: true }),
          sheetZone('Customers'),
        ],
        actions: [existing],
      });

      expect(result).toHaveLength(2);
      expect(result[1]).toEqual({
        name: 'Use Orders as filter',
        type: 'filter',
        source: ['Orders'],
        targets: ['Customers'],
        on: 'select',
        clear: 'show_all',
        fields: [],
      });
    }
  });

  it('does not synthesize an action when there are no other sheet names', () => {
    const result = withUseAsFilter({
      zones: [
        sheetZone('OnlySheet', { useAsFilter: true }),
        sheetZone('OnlySheet', { useAsFilter: true }),
        sheetZone('NotASheetTarget', { type: 'web', useAsFilter: true }),
      ],
      actions: [],
    });

    expect(result).toEqual([]);
  });

  it('does not mutate the input dashboard or its actions array', () => {
    const existing = makeAction({
      name: 'Existing action',
      source: ['Existing'],
      targets: ['Target'],
      fields: ['region'],
      clear: 'keep',
    });
    const dash = {
      zones: [
        sheetZone('Orders', { useAsFilter: true }),
        sheetZone('Customers'),
      ],
      actions: [existing],
    };
    const snapshot = JSON.parse(JSON.stringify(dash));

    const result = withUseAsFilter(dash);

    expect(dash).toEqual(snapshot);
    expect(result).not.toBe(dash.actions);
    expect(result[0]).toBe(existing);
  });
});

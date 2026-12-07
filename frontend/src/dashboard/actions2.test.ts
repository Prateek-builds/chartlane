// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import {
  computeEffects,
  navEffects,
  nextSelections,
} from './actions2';
import type { Selection } from './actions2';
import type { DashAction2 } from './spec2';

function makeAction(
  overrides: Partial<DashAction2> = {},
): DashAction2 {
  return {
    type: 'filter',
    source: ['Source'],
    targets: ['Target'],
    on: 'select',
    ...overrides,
  } as DashAction2;
}

function makeSelection(overrides: Partial<Selection> = {}): Selection {
  return {
    sheet: 'Source',
    field: 'Region',
    values: ['West'],
    ...overrides,
  };
}

describe('computeEffects', () => {
  it('applies filters and concatenates filters for the same target', () => {
    const effects = computeEffects(
      { actions: [makeAction()] },
      {
        first: makeSelection({ values: ['West'] }),
        second: makeSelection({
          field: 'Category',
          values: ['Furniture'],
        }),
      },
    );

    const filters = effects.filters['Target'] ?? [];
    expect(filters).toHaveLength(2);
    expect(filters[0]).toMatchObject({
      field: { field: 'Region' },
      values: ['West'],
    });
    expect(filters[1]).toMatchObject({
      field: { field: 'Category' },
      values: ['Furniture'],
    });
    expect(effects.highlights).toEqual({});
  });

  it('replaces highlights with the latest applicable selection', () => {
    const effects = computeEffects(
      { actions: [makeAction({ type: 'highlight' })] },
      {
        first: makeSelection({ values: ['West'] }),
        second: makeSelection({ values: ['East'] }),
      },
    );

    expect(effects.filters).toEqual({});
    expect(effects.highlights).toEqual({ Target: ['East'] });
  });

  it('skips selections excluded by a non-empty fields restriction', () => {
    const effects = computeEffects(
      { actions: [makeAction({ fields: ['Region'] })] },
      {
        allowed: makeSelection({ values: ['West'] }),
        blocked: makeSelection({
          field: 'Category',
          values: ['Furniture'],
        }),
      },
    );

    const filters = effects.filters['Target'] ?? [];
    expect(filters).toHaveLength(1);
    expect(filters[0]).toMatchObject({
      field: { field: 'Region' },
      values: ['West'],
    });
  });

  it('honors show_all, keep, and exclude clear behavior', () => {
    const effects = computeEffects(
      {
        actions: [
          makeAction({ clear: 'show_all', targets: ['ShowAll'] }),
          makeAction({ clear: 'keep', targets: ['Keep'] }),
          makeAction({ clear: 'exclude', targets: ['Exclude'] }),
        ],
      },
      { cleared: makeSelection({ values: [] }) },
    );

    expect(effects.filters['ShowAll']).toEqual([]);
    expect(effects.filters['Keep']).toBeUndefined();

    const excluded = effects.filters['Exclude'] ?? [];
    expect(excluded).toHaveLength(1);
    expect(excluded[0]).toMatchObject({
      field: { field: 'Region' },
      values: [],
      exclude: false,
    });
  });

  it('only applies actions matching the hover trigger', () => {
    const dash = { actions: [makeAction({ on: 'hover' })] };
    const selections = { current: makeSelection() };

    expect(computeEffects(dash, selections)).toEqual({
      filters: {},
      highlights: {}, highlightTuples: {},
    });
    expect(
      computeEffects(dash, selections, 'hover').filters['Target'],
    ).toHaveLength(1);
  });
});

describe('nextSelections', () => {
  it('keeps the previous selection when every select action keeps on clear', () => {
    const previous = makeSelection({ values: ['West'] });
    const prev: Record<string, Selection> = { Source: previous };
    const cleared = makeSelection({ values: [] });
    const keepDash = {
      actions: [
        makeAction({ clear: 'keep' }),
        makeAction({ type: 'highlight', clear: 'keep' }),
      ],
    };

    const kept = nextSelections(prev, cleared, keepDash);
    expect(kept).not.toBe(prev);
    expect(kept).toEqual(prev);

    const mixedDash = {
      actions: [
        makeAction({ clear: 'keep' }),
        makeAction({ clear: 'show_all' }),
      ],
    };
    expect(nextSelections(prev, cleared, mixedDash)).toEqual({});
    expect(nextSelections(prev, cleared, { actions: [] })).toEqual({});

    const replaced = nextSelections(
      prev,
      makeSelection({ values: ['East'] }),
      keepDash,
    );
    expect(replaced['Source']).toEqual({
      sheet: 'Source',
      field: 'Region',
      values: ['East'],
    });
    expect(prev['Source']?.values).toEqual(['West']);
  });
});

describe('navEffects', () => {
  it('creates goto effects using the first target and target mode', () => {
    const dash = {
      actions: [
        makeAction({
          type: 'goto_sheet',
          targets: ['Detail', 'Ignored'],
          targetMode: 'popup',
        }),
        makeAction({ type: 'goto_sheet', targets: ['Default'] }),
        makeAction({
          type: 'goto_sheet',
          source: ['Other'],
          targets: ['Ignored'],
        }),
      ],
    };

    expect(navEffects(dash, makeSelection())).toEqual([
      { kind: 'goto', sheet: 'Detail', mode: 'popup' },
      { kind: 'goto', sheet: 'Default', mode: 'tab' },
    ]);
    expect(
      navEffects(dash, makeSelection({ values: [] })),
    ).toEqual([]);
  });

  it('substitutes known URL tokens and removes unknown tokens', () => {
    const effects = navEffects(
      {
        actions: [
          makeAction({
            type: 'url',
            targets: [],
            fields: ['Category'],
            url:
              'https://example.test/search?region=<Region>' +
              '&category=<Category>&unknown=<Unknown>&again=<Region>',
            targetMode: 'popup',
          }),
        ],
      },
      makeSelection({ values: ['A & B'] }),
    );

    expect(effects).toEqual([
      {
        kind: 'url',
        url:
          'https://example.test/search?region=A%20%26%20B' +
          '&category=A%20%26%20B&unknown=&again=A%20%26%20B',
        mode: 'popup',
      },
    ]);
  });

  it('drops javascript and other unsupported URL schemes', () => {
    const effects = navEffects(
      {
        actions: [
          makeAction({
            type: 'url',
            targets: [],
            url: 'javascript:alert(1)',
          }),
          makeAction({
            type: 'url',
            targets: [],
            url: 'ftp://example.test/file',
          }),
          makeAction({
            type: 'url',
            targets: [],
            url: 'mailto:user@example.test',
          }),
        ],
      },
      makeSelection(),
    );

    expect(effects).toEqual([
      {
        kind: 'url',
        url: 'mailto:user@example.test',
        mode: 'tab',
      },
    ]);
  });

  it('honors the hover trigger for navigation actions', () => {
    const dash = {
      actions: [
        makeAction({
          type: 'goto_sheet',
          on: 'hover',
          targets: ['Detail'],
        }),
      ],
    };
    const selection = makeSelection();

    expect(navEffects(dash, selection)).toEqual([]);
    expect(navEffects(dash, selection, 'hover')).toEqual([
      { kind: 'goto', sheet: 'Detail', mode: 'tab' },
    ]);
  });
});

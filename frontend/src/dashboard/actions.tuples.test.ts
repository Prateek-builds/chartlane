// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { computeEffects, navEffects, nextSelections } from './actions2';
import type { Selection } from './actions2';
import type { DashAction2 } from './spec2';

const action = (o: Partial<DashAction2> = {}) =>
  ({ type: 'filter', source: ['Source'], targets: ['Target'], on: 'select', ...o }) as DashAction2;

// A mark on a view with two dimensions carries both of them.
const mark: Selection = {
  sheet: 'Source',
  field: 'Region',
  values: ['East'],
  tuples: [{ Region: 'East', Category: 'Furniture' }],
};

describe('selections as tuples of dimension values', () => {
  it('a filter action filters every dimension of the clicked mark (Region=East AND Category=Furniture)', () => {
    const effects = computeEffects({ actions: [action()] }, { Source: mark });
    const filters = effects.filters.Target;
    expect(filters.map((f) => [f.field.field, f.values])).toEqual([
      ['Region', ['East']],
      ['Category', ['Furniture']],
    ]);
  });

  it('several marks give each dimension the union of its values', () => {
    const effects = computeEffects(
      { actions: [action()] },
      {
        Source: {
          ...mark,
          tuples: [
            { Region: 'East', Category: 'Furniture' },
            { Region: 'West', Category: 'Furniture' },
          ],
        },
      },
    );
    expect(effects.filters.Target.map((f) => [f.field.field, f.values])).toEqual([
      ['Region', ['East', 'West']],
      ['Category', ['Furniture']],
    ]);
  });

  it('the action field list limits the dimensions that are passed on', () => {
    const effects = computeEffects({ actions: [action({ fields: ['Category'] })] }, { Source: mark });
    expect(effects.filters.Target.map((f) => f.field.field)).toEqual(['Category']);
    // none of the mark's dimensions are listed: the action does not fire
    expect(computeEffects({ actions: [action({ fields: ['Segment'] })] }, { Source: mark }).filters).toEqual({});
  });

  it('a highlight action passes the tuples, so only the matching marks stay lit', () => {
    const effects = computeEffects({ actions: [action({ type: 'highlight' })] }, { Source: mark });
    expect(effects.highlights.Target).toEqual(['East']);
    expect(effects.highlightTuples.Target).toEqual([{ Region: 'East', Category: 'Furniture' }]);
    const limited = computeEffects({ actions: [action({ type: 'highlight', fields: ['Category'] })] }, { Source: mark });
    expect(limited.highlightTuples.Target).toEqual([{ Category: 'Furniture' }]);
  });

  it('a selection with a single dimension behaves as before', () => {
    const effects = computeEffects(
      { actions: [action()] },
      { Source: { sheet: 'Source', field: 'Region', values: ['East'] } },
    );
    expect(effects.filters.Target).toHaveLength(1);
    expect(effects.highlightTuples).toEqual({});
  });

  it('nextSelections keeps the tuples; a URL action fills <Field> from any dimension of the mark', () => {
    const next = nextSelections({}, mark, { actions: [action()] });
    expect(next.Source.tuples).toEqual(mark.tuples);
    const nav = navEffects(
      { actions: [action({ type: 'url', targets: [], url: 'https://x.test/?r=<Region>&c=<Category>', fields: ['Region'] })] },
      mark,
    );
    expect(nav).toEqual([{ kind: 'url', url: 'https://x.test/?r=East&c=Furniture', mode: 'tab' }]);
  });
});

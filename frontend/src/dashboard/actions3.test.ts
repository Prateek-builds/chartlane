// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import {
  applySetMembers,
  paramEffects,
  setEffects,
} from './actions3';
import type { Selection } from './actions2';
import type { DashAction2 } from './spec2';

function makeSelection(values: string[] = ['East']): Selection {
  return {
    sheet: 'Sales',
    field: 'Region',
    values,
  };
}

function makeAction(
  overrides: Partial<DashAction2> = {},
): DashAction2 {
  return {
    type: 'parameter',
    source: ['Sales'],
    targets: [],
    on: 'select',
    ...overrides,
  } as DashAction2;
}

describe('paramEffects', () => {
  it('uses the first selected value for each matching parameter action', () => {
    const actions = [
      makeAction({ param: 'region', clear: 'keep' }),
      makeAction({ param: 'second-region' }),
      makeAction({ param: 'hover-only', on: 'hover' }),
      makeAction({ param: 'other-source', source: ['Other'] }),
      makeAction({
        type: 'set',
        param: 'not-a-parameter-action',
        set: 'Region set',
      }),
      makeAction(),
    ];
    const sel = makeSelection(['East', 'West']);

    expect(paramEffects({ actions }, sel)).toEqual([
      { param: 'region', value: 'East' },
      { param: 'second-region', value: 'East' },
    ]);
    expect(sel.values).toEqual(['East', 'West']);
  });

  it('honors the requested trigger', () => {
    const actions = [
      makeAction({ param: 'region', on: 'hover' }),
    ];

    expect(
      paramEffects({ actions }, makeSelection(), 'select'),
    ).toEqual([]);
    expect(
      paramEffects({ actions }, makeSelection(), 'menu'),
    ).toEqual([]);
    expect(
      paramEffects({ actions }, makeSelection(), 'hover'),
    ).toEqual([{ param: 'region', value: 'East' }]);
  });

  it('resets show_all, null, and unset clear rules but respects keep and exclude', () => {
    const actions = [
      makeAction({ param: 'show-all', clear: 'show_all' }),
      makeAction({ param: 'null-clear', clear: null }),
      makeAction({ param: 'unset-clear' }),
      makeAction({ param: 'keep', clear: 'keep' }),
      makeAction({ param: 'exclude', clear: 'exclude' }),
    ];

    expect(paramEffects({ actions }, makeSelection([]))).toEqual([
      { param: 'show-all', value: null },
      { param: 'null-clear', value: null },
      { param: 'unset-clear', value: null },
    ]);
  });
});

describe('setEffects', () => {
  it('deduplicates members while preserving their first-seen order', () => {
    const values = ['West', 'East', 'West', 'South', 'East'];
    const actions = [
      makeAction({
        type: 'set',
        set: 'Region set',
        clear: 'exclude',
      }),
    ];

    const result = setEffects(
      { actions },
      makeSelection(values),
    );

    expect(result).toEqual([
      {
        set: 'Region set',
        members: ['West', 'East', 'South'],
      },
    ]);
    expect(result[0]?.members).not.toBe(values);

    values.push('North');
    expect(result[0]?.members).toEqual(['West', 'East', 'South']);
  });

  it('clears show_all, null, and unset clear rules but respects keep and exclude', () => {
    const actions = [
      makeAction({
        type: 'set',
        set: 'show-all',
        clear: 'show_all',
      }),
      makeAction({ type: 'set', set: 'null-clear', clear: null }),
      makeAction({ type: 'set', set: 'unset-clear' }),
      makeAction({ type: 'set', set: 'keep', clear: 'keep' }),
      makeAction({
        type: 'set',
        set: 'exclude',
        clear: 'exclude',
      }),
    ];

    expect(setEffects({ actions }, makeSelection([]))).toEqual([
      { set: 'show-all', members: [] },
      { set: 'null-clear', members: [] },
      { set: 'unset-clear', members: [] },
    ]);
  });

  it('ignores trigger, source, type, and set-name mismatches', () => {
    const actions = [
      makeAction({ type: 'set', set: 'hover-set', on: 'hover' }),
      makeAction({
        type: 'set',
        set: 'other-source',
        source: ['Other'],
      }),
      makeAction({ type: 'set' }),
      makeAction({ type: 'parameter', param: 'region' }),
    ];

    expect(setEffects({ actions }, makeSelection())).toEqual([]);
    expect(
      setEffects({ actions }, makeSelection(), 'hover'),
    ).toEqual([{ set: 'hover-set', members: ['East'] }]);
  });
});

interface TestSet {
  name: string;
  field: string;
  members: string[];
  exclude?: boolean;
}

interface TestDatasource {
  id: string;
  title?: string;
  sets?: TestSet[];
}

describe('applySetMembers', () => {
  it('replaces matching sets across datasources without mutating inputs', () => {
    const regionOne: TestSet = {
      name: 'Region set',
      field: 'Region',
      members: ['Old one'],
      exclude: true,
    };
    const segment: TestSet = {
      name: 'Segment set',
      field: 'Segment',
      members: ['Consumer'],
    };
    const regionTwo: TestSet = {
      name: 'Region set',
      field: 'Region',
      members: ['Old two'],
    };
    const unrelated: TestSet = {
      name: 'Unrelated set',
      field: 'Category',
      members: ['Office Supplies'],
    };

    const first: TestDatasource = {
      id: 'first',
      title: 'First datasource',
      sets: [regionOne, segment],
    };
    const second: TestDatasource = {
      id: 'second',
      sets: [regionTwo],
    };
    const noMatch: TestDatasource = {
      id: 'no-match',
      sets: [unrelated],
    };
    const noSets: TestDatasource = { id: 'no-sets' };
    const datasources = [first, second, noMatch, noSets];
    const effectMembers = ['East', 'West'];

    const result = applySetMembers(datasources, [
      { set: 'Region set', members: effectMembers },
    ]);

    expect(result).not.toBe(datasources);
    expect(result[0]).not.toBe(first);
    expect(result[0]).toEqual({
      id: 'first',
      title: 'First datasource',
      sets: [
        {
          ...regionOne,
          members: ['East', 'West'],
        },
        segment,
      ],
    });
    expect(result[0]?.sets?.[0]?.members).not.toBe(effectMembers);
    expect(result[0]?.sets?.[1]).toBe(segment);

    expect(result[1]).not.toBe(second);
    expect(result[1]?.sets?.[0]).toEqual({
      ...regionTwo,
      members: ['East', 'West'],
    });
    expect(result[1]?.sets?.[0]?.members).not.toBe(
      result[0]?.sets?.[0]?.members,
    );

    expect(result[2]).toBe(noMatch);
    expect(result[3]).toBe(noSets);

    expect(regionOne.members).toEqual(['Old one']);
    expect(regionTwo.members).toEqual(['Old two']);
    expect(segment.members).toEqual(['Consumer']);
    expect(first.sets?.[0]).toBe(regionOne);
    expect(second.sets?.[0]).toBe(regionTwo);

    effectMembers.push('South');
    expect(result[0]?.sets?.[0]?.members).toEqual(['East', 'West']);
    expect(result[1]?.sets?.[0]?.members).toEqual(['East', 'West']);
  });

  it('applies empty member lists and preserves references when nothing matches', () => {
    const targetSet: TestSet = {
      name: 'Region set',
      field: 'Region',
      members: ['East'],
    };
    const datasource: TestDatasource = {
      id: 'source',
      sets: [targetSet],
    };

    const cleared = applySetMembers(
      [datasource],
      [{ set: 'Region set', members: [] }],
    );
    expect(cleared[0]).not.toBe(datasource);
    expect(cleared[0]?.sets?.[0]?.members).toEqual([]);
    expect(targetSet.members).toEqual(['East']);

    const unchanged = applySetMembers(
      [datasource],
      [{ set: 'Missing set', members: ['West'] }],
    );
    expect(unchanged).not.toBe([datasource]);
    expect(unchanged[0]).toBe(datasource);

    const noEffects = applySetMembers([datasource], []);
    expect(noEffects[0]).toBe(datasource);
  });
});

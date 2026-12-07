// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { modelReducer, nextIds, validateModel } from './reducer';
import { emptyModel } from './types';
import type { Join, Model } from './types';

function twoTables(): Model {
  let model = emptyModel();
  model = modelReducer(model, {
    type: 'addTable',
    table: { name: 'Orders', table: 'sales.orders' },
  });
  return modelReducer(model, {
    type: 'addTable',
    table: { name: 'Customers', table: 'sales.customers' },
  });
}

describe('emptyModel and nextIds', () => {
  it('creates independent empty collections', () => {
    const first = emptyModel();
    const second = emptyModel();
    expect(first).toEqual(second);
    expect(first.tables).not.toBe(second.tables);
    expect(first.logical).not.toBe(second.logical);
    expect(first.relationships).not.toBe(second.relationships);
  });

  it('allocates physical, logical, and union ids independently', () => {
    const initial = emptyModel();
    const first = modelReducer(initial, {
      type: 'addTable',
      table: { name: 'Orders', table: 'orders', connection: 'c1' },
    });

    expect(first.tables).toEqual([
      { id: 't1', name: 'Orders', table: 'orders', connection: 'c1' },
    ]);
    expect(first.logical).toEqual([
      {
        id: 'l1',
        name: 'Orders',
        physical: { root: 't1', joins: [], unions: [] },
      },
    ]);
    expect(initial).toEqual(emptyModel());
    expect(nextIds(first)).toEqual({
      tableId: 't2',
      logicalId: 'l2',
      unionId: 'u1',
    });

    const second = modelReducer(first, {
      type: 'addTable',
      table: { name: 'Recent', custom_sql: 'select 1', connection: 'c2' },
    });
    expect(second.tables[1]).toEqual({
      id: 't2',
      name: 'Recent',
      custom_sql: 'select 1',
      connection: 'c2',
    });
    expect(second.logical[1]?.physical.root).toBe('t2');
    expect(nextIds(second).tableId).toBe('t3');
    expect(nextIds(second).logicalId).toBe('l3');
  });
});

describe('relationships', () => {
  it('uses same-named root fields for default clauses', () => {
    const model = twoTables();
    const fields: Record<string, string[]> = {
      t1: ['id', 'customer_id', 'only_orders'],
      t2: ['id', 'customer_id', 'only_customers'],
    };
    const related = modelReducer(
      model,
      { type: 'addRelationship', relationship: { from: 'l1', to: 'l2' } },
      (tableId) => fields[tableId] ?? [],
    );

    expect(related.relationships).toEqual([
      {
        from: 'l1',
        to: 'l2',
        on: [
          { left: 'id', op: '=', right: 'id' },
          { left: 'customer_id', op: '=', right: 'customer_id' },
        ],
      },
    ]);
    expect(model.relationships).toEqual([]);
    expect(validateModel(related)).toEqual([]);
  });

  it('preserves an explicitly empty clause list and works without a lookup', () => {
    const model = twoTables();
    const explicit = modelReducer(model, {
      type: 'addRelationship',
      relationship: { from: 'l1', to: 'l2', on: [] },
    });
    const withoutLookup = modelReducer(model, {
      type: 'addRelationship',
      relationship: { from: 'l1', to: 'l2' },
    });
    expect(explicit.relationships[0]?.on).toEqual([]);
    expect(withoutLookup.relationships[0]?.on).toEqual([]);
  });

  it('updates and removes relationships by index without mutating the input', () => {
    const model = twoTables();
    const related = modelReducer(model, {
      type: 'addRelationship',
      relationship: {
        from: 'l1',
        to: 'l2',
        on: [{ left: 'customer_id', op: '=', right: 'id' }],
      },
    });
    const updated = modelReducer(related, {
      type: 'updateRelationship',
      index: 0,
      patch: {
        on: [{ left: 'customer_id', op: '!=', right: 'id' }],
        cardinality: { from: 'many', to: 'one' },
        integrity: { from: 'some', to: 'all' },
      },
    });

    expect(updated.relationships[0]).toEqual({
      from: 'l1',
      to: 'l2',
      on: [{ left: 'customer_id', op: '!=', right: 'id' }],
      cardinality: { from: 'many', to: 'one' },
      integrity: { from: 'some', to: 'all' },
    });
    expect(related.relationships[0]?.on).toEqual([
      { left: 'customer_id', op: '=', right: 'id' },
    ]);

    const removed = modelReducer(updated, { type: 'removeRelationship', index: 0 });
    expect(removed.relationships).toEqual([]);
    expect(modelReducer(removed, { type: 'removeRelationship', index: 0 })).toBe(
      removed,
    );
  });

  it('renames logical tables and removes relationships with their logical table', () => {
    const related = modelReducer(twoTables(), {
      type: 'addRelationship',
      relationship: {
        from: 'l1',
        to: 'l2',
        on: [{ left: 'id', op: '=', right: 'id' }],
      },
    });
    const renamed = modelReducer(related, {
      type: 'renameLogical',
      id: 'l2',
      name: 'Customer list',
    });
    expect(renamed.logical[1]?.name).toBe('Customer list');
    expect(related.logical[1]?.name).toBe('Customers');

    const removed = modelReducer(renamed, { type: 'removeLogical', id: 'l1' });
    expect(removed.logical.map((logical) => logical.id)).toEqual(['l2']);
    expect(removed.relationships).toEqual([]);
    expect(renamed.logical).toHaveLength(2);
  });
});

describe('physical joins and unions', () => {
  it('adds, updates, and removes a join immutably', () => {
    const model = twoTables();
    const join: Join = {
      left: 't1',
      right: 't2',
      type: 'inner',
      on: [{ left: 'customer_id', op: '=', right: 'id' }],
    };
    const joined = modelReducer(model, { type: 'addJoin', logicalId: 'l1', join });
    expect(joined.logical[0]?.physical.joins).toEqual([join]);
    expect(model.logical[0]?.physical.joins).toEqual([]);

    const updated = modelReducer(joined, {
      type: 'updateJoin',
      logicalId: 'l1',
      index: 0,
      patch: {
        type: 'left',
        on: [{ left: 'id', op: '>=', right: 'id' }],
      },
    });
    expect(updated.logical[0]?.physical.joins[0]).toEqual({
      left: 't1',
      right: 't2',
      type: 'left',
      on: [{ left: 'id', op: '>=', right: 'id' }],
    });
    expect(joined.logical[0]?.physical.joins[0]?.type).toBe('inner');

    const removed = modelReducer(updated, {
      type: 'removeJoin',
      logicalId: 'l1',
      index: 0,
    });
    expect(removed.logical[0]?.physical.joins).toEqual([]);
    expect(
      modelReducer(model, {
        type: 'removeJoin',
        logicalId: 'missing',
        index: 0,
      }),
    ).toBe(model);
  });

  it('assigns union ids, switches union modes, and removes unions', () => {
    const model = twoTables();
    const added = modelReducer(model, {
      type: 'addUnion',
      logicalId: 'l1',
      union: { tables: ['t2'], addSourceColumn: false },
    });
    expect(added.logical[0]?.physical.unions).toEqual([
      { id: 'u1', tables: ['t2'], addSourceColumn: false },
    ]);
    expect(nextIds(added).unionId).toBe('u2');

    const updated = modelReducer(added, {
      type: 'updateUnion',
      logicalId: 'l1',
      unionId: 'u1',
      patch: {
        wildcard: { pattern: 'sales_*', folder: 'warehouse' },
        addSourceColumn: true,
      },
    });
    expect(updated.logical[0]?.physical.unions).toEqual([
      {
        id: 'u1',
        wildcard: { pattern: 'sales_*', folder: 'warehouse' },
        addSourceColumn: true,
      },
    ]);
    expect(added.logical[0]?.physical.unions[0]?.tables).toEqual(['t2']);

    const removed = modelReducer(updated, {
      type: 'removeUnion',
      logicalId: 'l1',
      unionId: 'u1',
    });
    expect(removed.logical[0]?.physical.unions).toEqual([]);
  });
});

describe('validateModel', () => {
  it('reports duplicate ids, unknown references, empty fields, and invalid relationships', () => {
    const invalid: Model = {
      tables: [
        { id: 't1', name: 'A', table: 'a' },
        { id: 't1', name: 'Copy', custom_sql: 'select 1' },
      ],
      logical: [
        {
          id: 'l1',
          physical: {
            root: 'missing-root',
            joins: [
              {
                left: 't1',
                right: 'missing-right',
                type: 'inner',
                on: [{ left: '', op: '=', right: ' ' }],
              },
            ],
            unions: [{ id: 'u1', tables: ['missing-union'], addSourceColumn: false }],
          },
        },
        {
          id: 'l1',
          physical: {
            root: 't1',
            joins: [],
            unions: [
              { id: 'u1', wildcard: { pattern: 'sales_*' }, addSourceColumn: true },
            ],
          },
        },
      ],
      relationships: [
        { from: 'l1', to: 'l1', on: [] },
        {
          from: 'l1',
          to: 'missing-logical',
          on: [{ left: 'id', op: '=', right: 'id' }],
        },
      ],
    };

    expect(validateModel(invalid)).toEqual(
      expect.arrayContaining([
        'Duplicate physical table id "t1".',
        'Duplicate logical table id "l1".',
        'Duplicate union id "u1".',
        'Logical table "l1" references unknown physical table id "missing-root".',
        'Join 1 of logical table "l1" references unknown right physical table id "missing-right".',
        'Join 1 of logical table "l1" clause 1 has an empty left field.',
        'Join 1 of logical table "l1" clause 1 has an empty right field.',
        'Union "u1" of logical table "l1" references unknown physical table id "missing-union".',
        'Relationship 1 connects logical table "l1" to itself.',
        'Relationship 1 has no clauses.',
        'Relationship 2 references unknown logical table id "missing-logical" on its to side.',
      ]),
    );
  });
});

describe('pivot actions', () => {
  const base = (): Model => ({
    tables: [{ id: 't1', name: 'sales', table: 'main.sales' }],
    logical: [{ id: 'l1', physical: { root: 't1', joins: [], unions: [] } }],
    relationships: [],
  });

  it('adds a pivot over the chosen columns, renames its fields, and removes it', () => {
    const fields = () => [];
    let model = modelReducer(base(), { type: 'addPivot', logicalId: 'l1', columns: ['q1', 'q2'] }, fields);
    expect(model.logical[0].physical.pivots).toEqual([{ id: 'p1', columns: ['q1', 'q2'] }]);
    model = modelReducer(model, { type: 'renamePivotField', logicalId: 'l1', pivotId: 'p1', field: 'names', name: 'Quarter' }, fields);
    model = modelReducer(model, { type: 'renamePivotField', logicalId: 'l1', pivotId: 'p1', field: 'values', name: 'Amount' }, fields);
    expect(model.logical[0].physical.pivots).toEqual([{ id: 'p1', columns: ['q1', 'q2'], names: 'Quarter', values: 'Amount' }]);
    model = modelReducer(model, { type: 'removePivot', logicalId: 'l1', pivotId: 'p1' }, fields);
    expect('pivots' in model.logical[0].physical).toBe(false);
  });

  it('does not pivot an already pivoted column twice and ignores blank names', () => {
    const fields = () => [];
    let model = modelReducer(base(), { type: 'addPivot', logicalId: 'l1', columns: ['q1', 'q2'] }, fields);
    const again = modelReducer(model, { type: 'addPivot', logicalId: 'l1', columns: ['q1', 'q2'] }, fields);
    expect(again.logical[0].physical.pivots).toHaveLength(1);
    model = modelReducer(model, { type: 'renamePivotField', logicalId: 'l1', pivotId: 'p1', field: 'names', name: '  ' }, fields);
    expect(model.logical[0].physical.pivots![0].names).toBeUndefined();
  });
});

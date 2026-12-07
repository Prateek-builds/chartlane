// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type {
  Join,
  JoinClause,
  RelationshipClause,
  LogicalTable,
  Model,
  PhysicalLayer,
  PhysicalTable,
  Relationship,
  Union,
  UnionDefinition,
  UnionWildcard,
} from './types';

export interface RelationshipInput {
  from: string;
  to: string;
  on?: RelationshipClause[];
}

export type UnionInput = UnionDefinition & { id?: string };

export interface UnionPatch {
  id?: string;
  tables?: string[];
  wildcard?: UnionWildcard;
  addSourceColumn?: boolean;
}

export type ModelAction =
  | { type: 'addTable'; table: import('./types').PhysicalTableInput }
  | { type: 'removeLogical'; id: string }
  | { type: 'renameLogical'; id: string; name: string }
  | { type: 'addRelationship'; relationship: RelationshipInput }
  | { type: 'updateRelationship'; index: number; patch: Partial<Relationship> }
  | { type: 'removeRelationship'; index: number }
  | { type: 'addJoin'; logicalId: string; join: Join }
  | { type: 'updateJoin'; logicalId: string; index: number; patch: Partial<Join> }
  | { type: 'removeJoin'; logicalId: string; index: number }
  | { type: 'addUnion'; logicalId: string; union: UnionInput }
  | { type: 'updateUnion'; logicalId: string; unionId: string; patch: UnionPatch }
  | { type: 'removeUnion'; logicalId: string; unionId: string }
  | { type: 'addPivot'; logicalId: string; columns: string[] }
  | { type: 'renamePivotField'; logicalId: string; pivotId: string; field: 'names' | 'values'; name: string }
  | { type: 'removePivot'; logicalId: string; pivotId: string };

export interface NextIds {
  tableId: string;
  logicalId: string;
  unionId: string;
}

function nextId(ids: string[], prefix: string): string {
  let maximum = 0;
  for (const id of ids) {
    if (!id.startsWith(prefix)) continue;
    const suffix = id.slice(prefix.length);
    if (/^\d+$/.test(suffix)) {
      maximum = Math.max(maximum, Number.parseInt(suffix, 10));
    }
  }
  return `${prefix}${maximum + 1}`;
}

export function nextIds(model: Model): NextIds {
  const unionIds: string[] = [];
  for (const logical of model.logical) {
    for (const union of logical.physical.unions) unionIds.push(union.id);
  }
  return {
    tableId: nextId(model.tables.map((table) => table.id), 't'),
    logicalId: nextId(model.logical.map((logical) => logical.id), 'l'),
    unionId: nextId(unionIds, 'u'),
  };
}

function copyClauses<T extends JoinClause | RelationshipClause>(clauses: T[]): T[] {
  return clauses.map((clause) => ({ ...clause }));
}

function copyJoin(join: Join): Join {
  return { ...join, on: copyClauses(join.on) };
}

function normalizeUnion(input: UnionInput, fallbackId: string): Union {
  const id = input.id || fallbackId;
  const addSourceColumn = input.addSourceColumn ?? false;
  if (input.wildcard !== undefined) {
    return { id, addSourceColumn, wildcard: { ...input.wildcard } };
  }
  return { id, addSourceColumn, tables: [...(input.tables ?? [])] };
}

function mergeUnion(current: Union, patch: UnionPatch): Union {
  const id = patch.id ?? current.id;
  const addSourceColumn = patch.addSourceColumn ?? current.addSourceColumn;
  if (patch.wildcard !== undefined) {
    return { id, addSourceColumn, wildcard: { ...patch.wildcard } };
  }
  if (patch.tables !== undefined) {
    return { id, addSourceColumn, tables: [...patch.tables] };
  }
  if (current.wildcard !== undefined) {
    return { id, addSourceColumn, wildcard: { ...current.wildcard } };
  }
  return { id, addSourceColumn, tables: [...(current.tables ?? [])] };
}

function updatePhysical(
  model: Model,
  logicalId: string,
  update: (physical: PhysicalLayer) => PhysicalLayer,
): Model {
  const index = model.logical.findIndex((logical) => logical.id === logicalId);
  const current = index >= 0 ? model.logical[index] : undefined;
  if (!current) return model;
  const physical = update(current.physical);
  if (physical === current.physical) return model;
  const logical = model.logical.slice();
  logical[index] = { ...current, physical };
  return { ...model, logical };
}

function defaultRelationshipClauses(
  model: Model,
  input: RelationshipInput,
  fieldsOf?: (tableId: string) => string[],
): RelationshipClause[] {
  if (!fieldsOf) return [];
  const from = model.logical.find((logical) => logical.id === input.from);
  const to = model.logical.find((logical) => logical.id === input.to);
  if (!from || !to) return [];
  const rightFields = new Set(fieldsOf(to.physical.root));
  return fieldsOf(from.physical.root)
    .filter((field) => rightFields.has(field))
    .map((field) => ({ left: field, op: '=', right: field }));
}

export function modelReducer(
  model: Model,
  action: ModelAction,
  fieldsOf?: (tableId: string) => string[],
): Model {
  switch (action.type) {
    case 'addTable': {
      const ids = nextIds(model);
      const table: PhysicalTable = { ...action.table, id: ids.tableId };
      const logical: LogicalTable = {
        id: ids.logicalId,
        name: action.table.name,
        physical: { root: ids.tableId, joins: [], unions: [] },
      };
      return {
        ...model,
        tables: [...model.tables, table],
        logical: [...model.logical, logical],
      };
    }
    case 'removeLogical': {
      const logical = model.logical.filter((item) => item.id !== action.id);
      const relationships = model.relationships.filter(
        (item) => item.from !== action.id && item.to !== action.id,
      );
      if (
        logical.length === model.logical.length &&
        relationships.length === model.relationships.length
      ) {
        return model;
      }
      return { ...model, logical, relationships };
    }
    case 'renameLogical': {
      let changed = false;
      const logical = model.logical.map((item) => {
        if (item.id !== action.id) return item;
        changed = true;
        return { ...item, name: action.name };
      });
      return changed ? { ...model, logical } : model;
    }
    case 'addRelationship': {
      const clauses =
        action.relationship.on ??
        defaultRelationshipClauses(model, action.relationship, fieldsOf);
      const relationship: Relationship = {
        from: action.relationship.from,
        to: action.relationship.to,
        on: copyClauses(clauses),
      };
      return { ...model, relationships: [...model.relationships, relationship] };
    }
    case 'updateRelationship': {
      const current = model.relationships[action.index];
      if (!current) return model;
      const updated: Relationship = {
        ...current,
        ...action.patch,
        on: copyClauses(action.patch.on ?? current.on),
      };
      const relationships = model.relationships.slice();
      relationships[action.index] = updated;
      return { ...model, relationships };
    }
    case 'removeRelationship': {
      if (!model.relationships[action.index]) return model;
      return {
        ...model,
        relationships: model.relationships.filter((_, index) => index !== action.index),
      };
    }
    case 'addJoin':
      return updatePhysical(model, action.logicalId, (physical) => ({
        ...physical,
        joins: [...physical.joins, copyJoin(action.join)],
      }));
    case 'updateJoin':
      return updatePhysical(model, action.logicalId, (physical) => {
        const current = physical.joins[action.index];
        if (!current) return physical;
        const joins = physical.joins.slice();
        joins[action.index] = {
          ...current,
          ...action.patch,
          on: copyClauses(action.patch.on ?? current.on),
        };
        return { ...physical, joins };
      });
    case 'removeJoin':
      return updatePhysical(model, action.logicalId, (physical) => {
        if (!physical.joins[action.index]) return physical;
        return {
          ...physical,
          joins: physical.joins.filter((_, index) => index !== action.index),
        };
      });
    case 'addUnion': {
      const union = normalizeUnion(action.union, nextIds(model).unionId);
      return updatePhysical(model, action.logicalId, (physical) => ({
        ...physical,
        unions: [...physical.unions, union],
      }));
    }
    case 'updateUnion':
      return updatePhysical(model, action.logicalId, (physical) => {
        const index = physical.unions.findIndex((union) => union.id === action.unionId);
        const current = index >= 0 ? physical.unions[index] : undefined;
        if (!current) return physical;
        const unions = physical.unions.slice();
        unions[index] = mergeUnion(current, action.patch);
        return { ...physical, unions };
      });
    case 'removeUnion':
      return updatePhysical(model, action.logicalId, (physical) => {
        if (!physical.unions.some((union) => union.id === action.unionId)) {
          return physical;
        }
        return {
          ...physical,
          unions: physical.unions.filter((union) => union.id !== action.unionId),
        };
      });
    case 'addPivot':
      return updatePhysical(model, action.logicalId, (physical) => {
        const existing = physical.pivots ?? [];
        // columns that are already pivoted cannot be pivoted again
        const taken = new Set(existing.flatMap((pivot) => pivot.columns));
        const columns = action.columns.filter((column) => !taken.has(column));
        if (columns.length === 0) return physical;
        const id = nextId(existing.map((pivot) => pivot.id), 'p');
        return { ...physical, pivots: [...existing, { id, columns }] };
      });
    case 'renamePivotField':
      return updatePhysical(model, action.logicalId, (physical) => {
        const name = action.name.trim();
        if (!name || !physical.pivots?.some((pivot) => pivot.id === action.pivotId)) return physical;
        return {
          ...physical,
          pivots: physical.pivots.map((pivot) => (pivot.id === action.pivotId ? { ...pivot, [action.field]: name } : pivot)),
        };
      });
    case 'removePivot':
      return updatePhysical(model, action.logicalId, (physical) => {
        if (!physical.pivots?.some((pivot) => pivot.id === action.pivotId)) return physical;
        const pivots = physical.pivots.filter((pivot) => pivot.id !== action.pivotId);
        const { pivots: _drop, ...rest } = physical;
        return pivots.length > 0 ? { ...rest, pivots } : rest;
      });
    default:
      return model;
  }
}

function recordId(
  seen: Set<string>,
  id: string,
  kind: string,
  errors: string[],
): void {
  if (seen.has(id)) errors.push(`Duplicate ${kind} id "${id}".`);
  else seen.add(id);
}

export function validateModel(model: Model): string[] {
  const errors: string[] = [];
  const tableIds = new Set<string>();
  const logicalIds = new Set<string>();
  const unionIds = new Set<string>();

  for (const table of model.tables) {
    recordId(tableIds, table.id, 'physical table', errors);
  }
  for (const logical of model.logical) {
    recordId(logicalIds, logical.id, 'logical table', errors);
  }

  for (const logical of model.logical) {
    if (!tableIds.has(logical.physical.root)) {
      errors.push(
        `Logical table "${logical.id}" references unknown physical table id "${logical.physical.root}".`,
      );
    }
    logical.physical.joins.forEach((join, joinIndex) => {
      for (const side of ['left', 'right'] as const) {
        if (!tableIds.has(join[side])) {
          errors.push(
            `Join ${joinIndex + 1} of logical table "${logical.id}" references unknown ${side} physical table id "${join[side]}".`,
          );
        }
      }
      join.on.forEach((clause, clauseIndex) => {
        for (const side of ['left', 'right'] as const) {
          if ((typeof clause[side] === 'string' ? clause[side] as string : (clause[side] as { formula: string }).formula).trim() === '') {
            errors.push(
              `Join ${joinIndex + 1} of logical table "${logical.id}" clause ${clauseIndex + 1} has an empty ${side} field.`,
            );
          }
        }
      });
    });
    for (const union of logical.physical.unions) {
      recordId(unionIds, union.id, 'union', errors);
      for (const tableId of union.tables ?? []) {
        if (!tableIds.has(tableId)) {
          errors.push(
            `Union "${union.id}" of logical table "${logical.id}" references unknown physical table id "${tableId}".`,
          );
        }
      }
    }
  }

  model.relationships.forEach((relationship, index) => {
    for (const side of ['from', 'to'] as const) {
      if (!logicalIds.has(relationship[side])) {
        errors.push(
          `Relationship ${index + 1} references unknown logical table id "${relationship[side]}" on its ${side} side.`,
        );
      }
    }
    if (relationship.from === relationship.to) {
      errors.push(
        `Relationship ${index + 1} connects logical table "${relationship.from}" to itself.`,
      );
    }
    if (relationship.on.length === 0) {
      errors.push(`Relationship ${index + 1} has no clauses.`);
    }
  });

  return errors;
}

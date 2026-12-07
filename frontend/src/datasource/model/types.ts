// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export type JoinType = 'inner' | 'left' | 'right' | 'full';
export type JoinOperator = '=' | '<' | '>' | '<=' | '>=' | '!=';

/** A column name, or a join calculation written over the table's fields. */
export type JoinOperand = string | { formula: string };

export interface RelationshipClause {
  left: string;
  op: JoinOperator;
  right: string;
}

export interface JoinClause {
  left: JoinOperand;
  op: JoinOperator;
  right: JoinOperand;
}

export interface Join {
  left: string;
  right: string;
  type: JoinType;
  on: JoinClause[];
}

export interface UnionWildcard {
  pattern: string;
  folder?: string;
}

export type UnionSource =
  | { tables: string[]; wildcard?: never }
  | { wildcard: UnionWildcard; tables?: never };

export type UnionDefinition = UnionSource & {
  addSourceColumn: boolean;
};

export type Union = UnionDefinition & {
  id: string;
};

/** Columns turned into rows: one row per column holding its name and its value (Tableau's Pivot). */
export interface Pivot {
  id: string;
  columns: string[];
  names?: string;
  values?: string;
}

export interface PhysicalLayer {
  root: string;
  joins: Join[];
  unions: Union[];
  pivots?: Pivot[];
}

export interface LogicalTable {
  id: string;
  name?: string;
  physical: PhysicalLayer;
}

export type PhysicalTableInput = {
  name: string;
  connection?: string;
} & (
  | { table: string; custom_sql?: never }
  | { custom_sql: string; table?: never }
);

export type PhysicalTable = PhysicalTableInput & {
  id: string;
};

export type CardinalityValue = 'one' | 'many';

export interface Cardinality {
  from: CardinalityValue;
  to: CardinalityValue;
}

export type IntegrityValue = 'all' | 'some';

export interface Integrity {
  from: IntegrityValue;
  to: IntegrityValue;
}

export interface Relationship {
  from: string;
  to: string;
  on: RelationshipClause[];
  cardinality?: Cardinality;
  integrity?: Integrity;
}

export interface Model {
  tables: PhysicalTable[];
  logical: LogicalTable[];
  relationships: Relationship[];
}

export function emptyModel(): Model {
  return {
    tables: [],
    logical: [],
    relationships: [],
  };
}

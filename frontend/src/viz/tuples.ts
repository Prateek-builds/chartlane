// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/**
 * A selection is a set of tuples (Tableau): a clicked mark carries the value
 * of every dimension on the view, e.g. { Region: 'East', Category: 'Furniture' },
 * and filter / highlight actions and Keep Only / Exclude use all of them.
 */
import type { Filter, Pill, QueryResult } from '../types';

export type MarkTuple = Record<string, string>;

/** Dimension values of one mark (needs two or more dimensions, else a plain field/values selection is enough). */
export function tupleFromDatum(
  datum: Record<string, unknown>,
  result: QueryResult,
  /** Fields that cannot be grouped, filtered or listed in a tuple: set (In / Out) fields and Measure Names. */
  skipFields?: ReadonlySet<string>,
): MarkTuple | null {
  const tuple: MarkTuple = {};
  for (const column of result.columns) {
    if (column.role !== 'dimension') continue;
    if (skipFields?.has(column.field)) continue;
    const raw = datum[column.key];
    if (raw === undefined || raw === null) continue;
    if (tuple[column.field] === undefined) tuple[column.field] = String(raw);
  }
  return Object.keys(tuple).length > 1 ? tuple : null;
}

export function unionTuples(a: MarkTuple[], b: MarkTuple[]): MarkTuple[] {
  const seen = new Set<string>();
  const out: MarkTuple[] = [];
  for (const tuple of [...a, ...b]) {
    const key = JSON.stringify(Object.entries(tuple).sort());
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tuple);
  }
  return out;
}

/** The distinct values each field takes across the tuples, optionally for some fields only. */
export function valuesByField(
  tuples: readonly MarkTuple[],
  only?: readonly string[] | null,
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const tuple of tuples) {
    for (const [field, value] of Object.entries(tuple)) {
      if (only && only.length > 0 && !only.includes(field)) continue;
      const list = (out[field] ??= []);
      if (!list.includes(value)) list.push(value);
    }
  }
  return out;
}

/** A Vega expression that is true for a datum matching any tuple on all its fields. */
export function tupleExpression(
  tuples: readonly MarkTuple[],
  keyOf: (field: string) => string | null,
): string | null {
  const alternatives: string[] = [];
  for (const tuple of tuples) {
    const parts: string[] = [];
    for (const [field, value] of Object.entries(tuple)) {
      const key = keyOf(field);
      if (key === null) continue;
      parts.push(`toString(datum[${JSON.stringify(key)}]) === ${JSON.stringify(value)}`);
    }
    if (parts.length) alternatives.push(`(${parts.join(' && ')})`);
  }
  return alternatives.length ? alternatives.join(' || ') : null;
}

/**
 * Keep Only on a selection: one inclusion filter per dimension, each with the
 * values that dimension takes in the selected marks.
 */
export function keepOnlyTargets(sel: {
  field: string;
  values: string[];
  tuples?: MarkTuple[];
}): { field: string; values: string[] }[] {
  if (sel.tuples && sel.tuples.length > 0) {
    return Object.entries(valuesByField(sel.tuples)).map(([field, values]) => ({ field, values }));
  }
  return [{ field: sel.field, values: sel.values }];
}

/** Result rows that belong to the selected marks (every dimension of a tuple must match). */
export function rowsOfSelection(
  result: QueryResult,
  sel: { field: string; values: string[]; tuples?: MarkTuple[] },
): unknown[][] {
  if (sel.tuples && sel.tuples.length > 0) {
    const index = (field: string) => result.columns.findIndex((column) => column.field === field && column.role === 'dimension');
    return result.rows.filter((row) =>
      sel.tuples!.some((tuple) =>
        Object.entries(tuple).every(([field, value]) => {
          const at = index(field);
          return at < 0 || String(row[at]) === value;
        }),
      ),
    );
  }
  return result.rows.filter((row) => sel.values.every((value) => row.some((cell) => String(cell) === value)));
}

/**
 * The engine's tuples filter (Keep Only / Exclude of exact combinations):
 * { kind: 'tuples', fields, tuples: [[east, furniture], ...], exclude }.
 * `field` is the first pill so the rest of the UI keeps working; the engine ignores it.
 * Returns null for a selection of one dimension (a plain categorical filter does that).
 */
export function tupleFilter(
  sel: { tuples?: MarkTuple[] },
  exclude: boolean,
): Filter | null {
  const tuples = sel.tuples ?? [];
  if (tuples.length === 0) return null;
  const names = Object.keys(tuples[0]);
  if (names.length < 2) return null;
  const pills: Pill[] = names.map((field) => ({
    field,
    agg: 'NONE',
    discrete: true,
    date: null,
    tableCalc: null,
    alias: null,
  }));
  return {
    field: pills[0],
    kind: 'tuples',
    fields: pills,
    tuples: tuples.map((tuple) => names.map((name) => tuple[name] ?? null)),
    exclude,
    context: false,
    show: false,
  };
}

const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;
const ref = (field: string) => `[${field.replace(/]/g, ']]')}]`;

/** A formula condition that is true for rows matching any tuple on all its fields. */
export function tupleCondition(tuples: readonly MarkTuple[]): string {
  return tuples
    .map((tuple) => `(${Object.entries(tuple).map(([field, value]) => `${ref(field)} = ${quote(value)}`).join(' AND ')})`)
    .join(' OR ');
}

/**
 * A combined-field set (Tableau: Create Set on marks of several dimensions) as a
 * calculated field: 'In' for the selected combinations, 'Out' for the rest.
 */
export function combinedSetFormula(tuples: readonly MarkTuple[]): string {
  return `IF ${tupleCondition(tuples)} THEN 'In' ELSE 'Out' END`;
}

/** A combined-field group: the selected combinations get one label, the others keep their own "A, B" label. */
export function combinedGroupFormula(tuples: readonly MarkTuple[]): string {
  const fields = Object.keys(tuples[0] ?? {});
  const own = fields.map((field) => `STR(${ref(field)})`).join(" + ', ' + ");
  const label = tuples.map((tuple) => Object.values(tuple).join(', ')).join(' / ');
  return `IF ${tupleCondition(tuples)} THEN ${quote(label)} ELSE ${own} END`;
}

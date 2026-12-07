// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { datePartLabel, exactDateLabel } from '../datePartLabel';
import { MEASURE_NAMES, MEASURE_VALUES, pillLabel } from '../types';
import type {
  Agg,
  Pill,
  QueryColumn,
  QueryResult,
  QueryValue,
  SheetSpec,
  SortSpec,
} from '../types';

export interface HeaderNode {
  label: string;
  field: string;
  span: number;
  level: number;
  children: HeaderNode[];
  isTotal?: boolean;
  path: string[];
}

export interface CellValue {
  name: string;
  value: number | string | null;
  raw: unknown;
}

export interface Cell {
  values: CellValue[];
  mark?: { color?: number | string };
}

export interface RowHeaderCell {
  label: string;
  field: string;
  level: number;
  rowSpan: number;
  colSpan: number;
  collapsed: boolean;
  isTotal?: boolean;
  path: string[];
}

export interface RowEntry {
  key: string;
  headers: RowHeaderCell[];
  cells: (Cell | null)[];
  path: string[];
  isTotal?: boolean;
}

export interface Crosstab {
  rowHeaders: HeaderNode[];
  colHeaders: HeaderNode[];
  rowDepth: number;
  colDepth: number;
  cells: (Cell | null)[][];
  rowLabels: string[];
  colLabels: string[];
  flatRows: RowEntry[];
}

interface Level {
  pill: Pill;
  field: string;
  label: string;
  special: boolean;
  index: number;
}

interface PathPart {
  raw: unknown;
  label: string;
}

interface ValueDef {
  index: number;
  name: string;
  field: string;
  agg: Agg;
}

interface Entry {
  source: number;
  rowPath: PathPart[];
  colPath: PathPart[];
  values: CellValue[];
  color?: number | string;
}

interface INode {
  label: string;
  field: string;
  level: number;
  raw: unknown;
  path: string[];
  parts: PathPart[];
  rows: Set<number>;
  children: INode[];
  childMap: Map<string, INode>;
}

interface HeaderLine {
  nodes: HeaderNode[];
  total?: HeaderNode;
}

interface RowSpec {
  kind: 'base' | 'sub' | 'grand';
  sources: number[];
  base?: number;
  provided?: Cell | null;
}

function text(value: unknown): string {
  return value == null ? 'Null' : String(value);
}

function part(value: unknown, datePart?: string | null, mode?: string | null): PathPart {
  if (datePart && mode === 'trunc') return { raw: value, label: exactDateLabel(datePart, value) };
  return { raw: value, label: datePart ? datePartLabel(datePart, value) : text(value) };
}

function scalar(value: unknown): number | string | null {
  if (value == null) return null;
  if (typeof value === 'number' || typeof value === 'string') return value;
  return String(value);
}

function colorValue(value: unknown): number | string | undefined {
  if (typeof value === 'number' || typeof value === 'string') return value;
  return value == null ? undefined : String(value);
}

function isNamesColumn(c: QueryColumn): boolean {
  return c.field === MEASURE_NAMES || c.name === 'Measure Names' || c.key === 'measure_names';
}

function isValuesColumn(c: QueryColumn): boolean {
  return c.field === MEASURE_VALUES || c.name === 'Measure Values' || c.key === 'measure_values';
}

function specialIndex(columns: QueryColumn[], names: boolean, shelf?: string): number {
  const predicate = names ? isNamesColumn : isValuesColumn;
  let index = columns.findIndex((c) => c.shelf === shelf && predicate(c));
  if (index < 0) index = columns.findIndex(predicate);
  return index;
}

function findColumn(columns: QueryColumn[], pill: Pill, shelf?: string): number {
  const matches = (c: QueryColumn) =>
    c.field === pill.field ||
    c.name === pillLabel(pill) ||
    (pill.alias != null && c.name === pill.alias);
  // Several pills can share one field (YEAR, QUARTER and MONTH of Order
  // Date): the display name identifies the column, the field is the fallback.
  const exactName = (c: QueryColumn) =>
    c.name === pillLabel(pill) || (pill.alias != null && c.name === pill.alias);
  let index = columns.findIndex((c) => c.shelf === shelf && exactName(c));
  if (index < 0) index = columns.findIndex((c) => c.shelf === shelf && matches(c));
  if (index < 0) index = columns.findIndex(exactName);
  if (index < 0) index = columns.findIndex(matches);
  return index;
}

function levelsFor(pills: Pill[], shelf: string, columns: QueryColumn[]): Level[] {
  const dimensions: Pill[] = [];
  let namesPill: Pill | undefined;

  for (const pill of pills) {
    if (pill.field === MEASURE_NAMES) {
      namesPill = pill;
      continue;
    }
    if (pill.field === MEASURE_VALUES) continue;
    const index = findColumn(columns, pill, shelf);
    const meta = index >= 0 ? columns[index] : undefined;
    if (meta ? meta.role === 'dimension' : pill.agg === 'NONE' || pill.discrete) {
      dimensions.push(pill);
    }
  }

  const fallback = columns
    .map((c, index) => ({ c, index }))
    .filter(({ c }) => c.shelf === shelf && c.role === 'dimension' && !isNamesColumn(c))
    .map(({ index }) => index);

  const levels = dimensions.map((pill, i): Level => {
    let index = findColumn(columns, pill, shelf);
    if (index < 0) index = fallback[i] ?? -1;
    return {
      pill,
      field: pill.field,
      label: pillLabel(pill),
      special: false,
      index,
    };
  });

  // Measure Names is always the innermost header, irrespective of pill position.
  if (namesPill) {
    levels.push({
      pill: namesPill,
      field: MEASURE_NAMES,
      label: 'Measure Names',
      special: true,
      index: specialIndex(columns, true, shelf),
    });
  }
  return levels;
}

function rawKey(value: unknown): string {
  return `${typeof value}:${String(value)}`;
}

function pathKey(parts: PathPart[] | string[]): string {
  return JSON.stringify(parts.map((p) => (typeof p === 'string' ? p : p.label)));
}

function compareRaw(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true });
}

function fieldMetric(
  node: INode,
  sort: SortSpec,
  columns: QueryColumn[],
  sourceRows: QueryValue[][],
): number {
  if (!sort.pill) return 0;
  const index = findColumn(columns, sort.pill);
  if (index < 0) return 0;
  const values = [...node.rows]
    .map((r) => sourceRows[r]?.[index])
    .filter((v): v is number => typeof v === 'number');
  if (!values.length) return 0;
  const agg = sort.pill.agg;
  if (agg === 'AVG') return values.reduce((a, b) => a + b, 0) / values.length;
  if (agg === 'MIN') return Math.min(...values);
  if (agg === 'MAX') return Math.max(...values);
  if (agg === 'COUNT' || agg === 'COUNTD') return values.length;
  return values.reduce((a, b) => a + b, 0);
}

function buildTree(
  levels: Level[],
  entries: Entry[],
  axis: 'row' | 'col',
  measureOrder: string[],
  sorts: SortSpec[],
  columns: QueryColumn[],
  sourceRows: QueryValue[][],
): INode[] {
  const root: INode = {
    label: '',
    field: '',
    level: -1,
    raw: null,
    path: [],
    parts: [],
    rows: new Set(),
    children: [],
    childMap: new Map(),
  };

  const insert = (parent: INode, parts: PathPart[], depth: number, source: number) => {
    if (depth >= parts.length) return;
    const current = parts[depth]!;
    const key = rawKey(current.raw);
    let node = parent.childMap.get(key);
    if (!node) {
      node = {
        label: current.label,
        field: levels[depth]?.field ?? '',
        level: depth,
        raw: current.raw,
        path: [],
        parts: [],
        rows: new Set(),
        children: [],
        childMap: new Map(),
      };
      node.parts = [...parent.parts, current];
      node.path = node.parts.map((p) => p.label);
      parent.childMap.set(key, node);
      parent.children.push(node);
    }
    if (source >= 0) node.rows.add(source);
    insert(node, parts, depth + 1, source);
  };

  for (const entry of entries) {
    insert(root, axis === 'row' ? entry.rowPath : entry.colPath, 0, entry.source);
  }

  const specialDepth = levels.findIndex((level) => level.special);
  if (specialDepth >= 0 && measureOrder.length) {
    let parents: INode[] = [root];
    if (specialDepth > 0) {
      parents = [];
      const visit = (nodes: INode[], depth: number) => {
        for (const node of nodes) {
          if (depth === specialDepth - 1) parents.push(node);
          else visit(node.children, depth + 1);
        }
      };
      visit(root.children, 0);
    }
    for (const parent of parents) {
      const existing = new Set(parent.children.map((child) => child.label));
      for (const name of measureOrder) {
        if (!existing.has(name)) {
          insert(root, [...parent.parts, part(name)], 0, -1);
          existing.add(name);
        }
      }
    }
  }

  const sortNodes = (nodes: INode[]) => {
    if (!nodes.length) return;
    const level = levels[nodes[0]!.level];
    const sort = level
      ? sorts.find((s) => s.field === level.field || s.field === level.label)
      : undefined;
    const direction = sort?.direction === 'desc' ? -1 : 1;

    nodes.sort((a, b) => {
      let comparison = 0;
      if (sort?.by === 'manual') {
        const order = sort.order ?? [];
        const position = (node: INode) => {
          const index = order.findIndex(
            (value) => value === node.raw || String(value) === String(node.raw),
          );
          return index < 0 ? order.length : index;
        };
        comparison = position(a) - position(b);
      } else if (sort?.by === 'field' && sort.pill) {
        comparison =
          fieldMetric(a, sort, columns, sourceRows) - fieldMetric(b, sort, columns, sourceRows);
      } else if (level?.special && !sort) {
        const rank = (node: INode) => {
          const index = measureOrder.indexOf(node.label);
          return index < 0 ? measureOrder.length : index;
        };
        comparison = rank(a) - rank(b);
      } else if (sort?.by === 'alpha') {
        comparison = a.label.localeCompare(b.label, undefined, { numeric: true });
      } else {
        comparison = compareRaw(a.raw, b.raw);
      }
      if (comparison !== 0) return comparison * direction;
      return a.label.localeCompare(b.label, undefined, { numeric: true });
    });

    for (const node of nodes) sortNodes(node.children);
  };

  sortNodes(root.children);
  return root.children;
}

function toHeader(node: INode): HeaderNode {
  const children = node.children.map(toHeader);
  return {
    label: node.label,
    field: node.field,
    span: children.length ? children.reduce((sum, child) => sum + child.span, 0) : 1,
    level: node.level,
    children,
    path: [...node.path],
  };
}

function totalHeader(label: string, field: string, path: string[]): HeaderNode {
  return { label, field, span: 1, level: 0, children: [], isTotal: true, path };
}

function leaves(nodes: INode[]): INode[] {
  const output: INode[] = [];
  const visit = (node: INode) => {
    if (node.children.length) node.children.forEach(visit);
    else output.push(node);
  };
  nodes.forEach(visit);
  return output;
}

function mergeValues(cell: Cell, values: CellValue[]) {
  for (const value of values) {
    const existing = cell.values.find((candidate) => candidate.name === value.name);
    if (!existing) cell.values.push({ ...value });
    else if (existing.raw == null && value.raw != null) {
      existing.raw = value.raw;
      existing.value = value.value;
    }
  }
}

function headerLines(headers: HeaderNode[]): HeaderLine[] {
  const lines: HeaderLine[] = [];
  const walk = (nodes: HeaderNode[], ancestors: HeaderNode[]) => {
    for (const node of nodes) {
      if (node.isTotal && !node.children.length) {
        lines.push({ nodes: [node], total: node });
      } else if (node.children.length) {
        walk(node.children, [...ancestors, node]);
      } else {
        lines.push({ nodes: [...ancestors, node] });
      }
    }
  };
  walk(headers, []);
  return lines;
}

export function flattenRows(ct: Crosstab): RowEntry[] {
  let lines = headerLines(ct.rowHeaders);
  if (ct.rowDepth === 0 && lines.length < ct.cells.length) {
    const implicit = Array.from({ length: ct.cells.length - lines.length }, () => ({ nodes: [] }));
    lines = [...implicit, ...lines];
  }

  const output: RowEntry[] = [];
  for (let i = 0; i < lines.length && i < ct.cells.length; i += 1) {
    const line = lines[i]!;
    const headers: RowHeaderCell[] = [];

    if (line.total) {
      headers.push({
        label: line.total.label,
        field: line.total.field,
        level: 0,
        rowSpan: 1,
        colSpan: Math.max(1, ct.rowDepth),
        collapsed: false,
        isTotal: true,
        path: [...line.total.path],
      });
    } else {
      for (let level = 0; level < ct.rowDepth; level += 1) {
        const node = line.nodes[level];
        if (!node) continue;
        const previous = lines[i - 1];
        const collapsed = Boolean(previous && !previous.total && previous.nodes[level] === node);
        headers.push({
          label: node.label,
          field: node.field,
          level,
          rowSpan: collapsed ? 0 : node.span,
          colSpan: !node.children.length && level < ct.rowDepth - 1 ? ct.rowDepth - level : 1,
          collapsed,
          path: [...node.path],
        });
      }
    }

    const path = line.total?.path ?? line.nodes[line.nodes.length - 1]?.path ?? [];
    output.push({
      key: `${path.join('\u001f') || '__row__'}#${i}`,
      headers,
      cells: ct.cells[i] ?? [],
      path: [...path],
      ...(line.total ? { isTotal: true } : {}),
    });
  }
  return output;
}

export function buildCrosstab(sheet: SheetSpec, result: QueryResult): Crosstab {
  const columns = result.columns ?? [];
  const sourceRows = result.rows ?? [];
  const rowLevels = levelsFor(sheet.rows ?? [], 'rows', columns);
  const colLevels = levelsFor(sheet.columns ?? [], 'columns', columns);
  const nameIndex = specialIndex(columns, true);
  const valueIndex = specialIndex(columns, false);
  const used = new Set(
    [...rowLevels, ...colLevels].map((level) => level.index).filter((index) => index >= 0),
  );

  const candidates: ValueDef[] = [];
  columns.forEach((column, index) => {
    if (
      index === nameIndex ||
      index === valueIndex ||
      used.has(index) ||
      column.shelf === 'color' ||
      column.shelf === 'filter'
    ) {
      return;
    }
    if (column.role === 'measure' || column.shelf === 'measure_values') {
      candidates.push({
        index,
        name: column.name,
        field: column.field,
        agg: column.agg,
      });
    }
  });

  const defs: ValueDef[] = [];
  for (const pill of sheet.measureValues ?? []) {
    const index = candidates.findIndex(
      (def) => def.field === pill.field || def.name === pillLabel(pill),
    );
    if (index >= 0) defs.push(candidates.splice(index, 1)[0]!);
  }
  defs.push(...candidates);

  const generic: ValueDef | undefined =
    valueIndex >= 0
      ? {
          index: valueIndex,
          name: 'Measure Values',
          field: MEASURE_VALUES,
          agg: columns[valueIndex]?.agg ?? 'NONE',
        }
      : undefined;
  if (generic) defs.push(generic);

  const withoutGeneric = defs.filter((def) => def.index !== valueIndex);
  const valueDefs = withoutGeneric.length ? withoutGeneric : defs;
  const resultMeasureNames = result.measureNames ?? [];
  const nameForDef = (def: ValueDef, index: number): string =>
    resultMeasureNames.find((name) => name === def.name || name === def.field) ??
    (resultMeasureNames.length === valueDefs.length ? resultMeasureNames[index] : undefined) ??
    def.name;

  const aggByName = new Map<string, Agg>();
  valueDefs.forEach((def, index) => {
    aggByName.set(def.name, def.agg);
    aggByName.set(nameForDef(def, index), def.agg);
  });

  const valueFrom = (row: QueryValue[], def: ValueDef, name: string): CellValue => {
    const raw = row[def.index];
    aggByName.set(name, def.agg);
    return { name, value: scalar(raw), raw };
  };

  const rowName = (row: QueryValue[]): string | null => {
    if (nameIndex < 0 || row[nameIndex] == null) return null;
    return String(row[nameIndex]);
  };

  const pickDef = (row: QueryValue[], name: string): ValueDef | undefined => {
    if (generic) return generic;
    const exact = defs.find((def) => def.name === name || def.field === name);
    if (exact) return exact;
    if (defs.length === 1) return defs[0];
    return defs.find((def) => row[def.index] != null);
  };

  const readValues = (row: QueryValue[]): CellValue[] => {
    const name = rowName(row);
    if (name !== null) {
      const def = pickDef(row, name);
      return def ? [valueFrom(row, def, name)] : [];
    }
    // Totals are sometimes returned as just the measure values, without the
    // dimension padding present in ordinary result rows.
    if (row.length === valueDefs.length && row.length !== columns.length) {
      return valueDefs.map((def, index) => {
        const raw = row[index];
        const valueName = nameForDef(def, index);
        aggByName.set(valueName, def.agg);
        return { name: valueName, value: scalar(raw), raw };
      });
    }
    return valueDefs.map((def, index) => valueFrom(row, def, nameForDef(def, index)));
  };

  const colorPill = sheet.marks?.color;
  let colorIndex = colorPill ? findColumn(columns, colorPill, 'color') : -1;
  if (colorPill && colorIndex < 0) colorIndex = columns.findIndex((c) => c.shelf === 'color');

  const rowHasNames = rowLevels.some((level) => level.special);
  const colHasNames = colLevels.some((level) => level.special);
  const hasNameHeader = rowHasNames || colHasNames;
  const entries: Entry[] = [];

  for (let source = 0; source < sourceRows.length; source += 1) {
    const row = sourceRows[source]!;
    const rowBase = rowLevels.filter((level) => !level.special).map((level) => part(row[level.index], level.pill.date?.part, level.pill.date?.mode));
    const colBase = colLevels.filter((level) => !level.special).map((level) => part(row[level.index], level.pill.date?.part, level.pill.date?.mode));
    const color = colorIndex >= 0 ? colorValue(row[colorIndex]) : undefined;
    const name = rowName(row);

    const pathsFor = (measureName: string) => ({
      rowPath: rowHasNames ? [...rowBase, part(measureName)] : rowBase,
      colPath: colHasNames ? [...colBase, part(measureName)] : colBase,
    });

    if (name !== null) {
      const def = pickDef(row, name);
      entries.push({
        source,
        ...pathsFor(name),
        values: def ? [valueFrom(row, def, name)] : [],
        color,
      });
    } else if (hasNameHeader) {
      if (valueDefs.length) {
        valueDefs.forEach((def, index) => {
          const measureName = nameForDef(def, index);
          entries.push({
            source,
            ...pathsFor(measureName),
            values: [valueFrom(row, def, measureName)],
            color,
          });
        });
      } else {
        for (const measureName of resultMeasureNames) {
          entries.push({ source, ...pathsFor(measureName), values: [], color });
        }
      }
    } else {
      entries.push({ source, rowPath: rowBase, colPath: colBase, values: readValues(row), color });
    }
  }

  const valueOrder: string[] = [];
  const addOrder = (name: string) => {
    if (!valueOrder.includes(name)) valueOrder.push(name);
  };
  resultMeasureNames.forEach(addOrder);
  valueDefs.forEach((def, index) => {
    // The generic long-form value column is not itself a measure header.
    if (def.index !== valueIndex) addOrder(nameForDef(def, index));
  });
  entries.forEach((entry) => entry.values.forEach((value) => addOrder(value.name)));

  const sorts = sheet.sort ?? [];
  const rowRoots = buildTree(rowLevels, entries, 'row', valueOrder, sorts, columns, sourceRows);
  const colRoots = buildTree(colLevels, entries, 'col', valueOrder, sorts, columns, sourceRows);
  const rowLeaves = leaves(rowRoots);
  const colLeaves = leaves(colRoots);
  const rowCount = Math.max(1, rowLeaves.length);
  const colCount = Math.max(1, colLeaves.length);

  const rowIndex = new Map<string, number>();
  const colIndex = new Map<string, number>();
  if (rowLeaves.length) rowLeaves.forEach((leaf, index) => rowIndex.set(pathKey(leaf.path), index));
  else rowIndex.set('[]', 0);
  if (colLeaves.length) colLeaves.forEach((leaf, index) => colIndex.set(pathKey(leaf.path), index));
  else colIndex.set('[]', 0);

  const baseCells: (Cell | null)[][] = Array.from({ length: rowCount }, () =>
    Array<Cell | null>(colCount).fill(null),
  );

  for (const entry of entries) {
    const r = rowIndex.get(pathKey(entry.rowPath));
    const c = colIndex.get(pathKey(entry.colPath));
    if (r == null || c == null || (!entry.values.length && entry.color === undefined)) continue;
    let cell = baseCells[r]![c];
    if (!cell) {
      cell = { values: [] };
      baseCells[r]![c] = cell;
    }
    mergeValues(cell, entry.values);
    if (entry.color !== undefined) cell.mark = { ...cell.mark, color: entry.color };
  }

  const rank = new Map(valueOrder.map((name, index) => [name, index]));
  const sortCellValues = (cell: Cell | null) => {
    cell?.values.sort(
      (a, b) => (rank.get(a.name) ?? valueOrder.length) - (rank.get(b.name) ?? valueOrder.length),
    );
  };
  baseCells.forEach((row) => row.forEach(sortCellValues));

  // Totals rows have the layout of a detail row (same columns as result.columns), so they are read like one.
  const providedCell = (rows: QueryValue[][]): Cell | null => {
    const cell: Cell = { values: [] };
    for (const row of rows) mergeValues(cell, readValues(row));
    return cell.values.length ? cell : null;
  };

  const providedGrand = providedCell(result.totals?.grand ?? []);
  const totalCell = (sources: (Cell | null)[], provided: Cell | null = null): Cell | null => {
    const names: string[] = [];
    const addName = (name: string) => {
      if (!names.includes(name)) names.push(name);
    };
    sources.forEach((cell) => cell?.values.forEach((value) => addName(value.name)));
    provided?.values.forEach((value) => addName(value.name));
    names.sort((a, b) => (rank.get(a) ?? valueOrder.length) - (rank.get(b) ?? valueOrder.length));

    const values: CellValue[] = [];
    for (const name of names) {
      const existing = sources.flatMap(
        (cell) => cell?.values.filter((value) => value.name === name) ?? [],
      );
      const supplied = provided?.values.find((value) => value.name === name);
      const numeric = existing
        .map((value) => value.value)
        .filter((value): value is number => typeof value === 'number');
      const agg = aggByName.get(name);
      // Total Using: a mode other than Sum/Automatic (on the pill, per measure, or sheet-wide) means the engine's
      // own total is the answer; summing the displayed cells would turn an average back into a sum.
      const pillMode = [...sheet.rows, ...sheet.columns, ...sheet.measureValues, ...(sheet.marks.label ?? []), ...(sheet.marks.detail ?? []), ...(sheet.marks.tooltip ?? [])].find((p) => p.totalUsing && (pillLabel(p) === name || p.field === name))?.totalUsing;
      const mode = pillMode ?? (sheet.totals?.aggregations as Record<string, string> | undefined)?.[name] ?? sheet.totals?.aggregation;
      const engineTotal = mode !== undefined && mode !== 'auto' && mode !== 'sum';
      let raw: unknown;
      if (supplied && (engineTotal || agg !== 'SUM' || !numeric.length)) raw = supplied.raw;
      else if (numeric.length) raw = numeric.reduce((a, b) => a + b, 0);
      else raw = null;
      if (existing.length || supplied) values.push({ name, value: scalar(raw), raw });
    }
    return values.length ? { values } : null;
  };

  const rowHeaders: HeaderNode[] = [];
  const specs: RowSpec[] = [];
  const leafIndex = new Map<INode, number>(rowLeaves.map((leaf, index) => [leaf, index]));
  const wantSubtotals = Boolean(sheet.totals?.subtotals && rowLevels.length && rowRoots.length);
  const subRows = result.totals?.sub ?? [];
  const subWidth = nameIndex >= 0 && resultMeasureNames.length > 1 ? resultMeasureNames.length : 1;
  // Subtotal rows come in the engine's order, not the headers', so each group's rows are matched by its member in the
  // first row dimension's column (position only for Measure Values, whose totals carry no member).
  const subKeyIndex = rowLevels[0]?.index ?? -1;
  const subRowsFor = (root: INode, groupIndex: number): QueryValue[][] => {
    const member = String(root.raw);
    const own = subRows.filter((row) => subKeyIndex >= 0 && row[subKeyIndex] != null && String(row[subKeyIndex]) === member);
    if (own.length) return own;
    return subRows.slice(groupIndex * subWidth, (groupIndex + 1) * subWidth);
  };

  if (!rowLeaves.length) {
    specs.push({ kind: 'base', base: 0, sources: [0] });
  } else {
    rowRoots.forEach((root, groupIndex) => {
      rowHeaders.push(toHeader(root));
      const groupLeaves = leaves([root]);
      const sources = groupLeaves.map((leaf) => leafIndex.get(leaf)!);
      groupLeaves.forEach((leaf) => {
        specs.push({ kind: 'base', base: leafIndex.get(leaf)!, sources: [leafIndex.get(leaf)!] });
      });
      if (wantSubtotals) {
        rowHeaders.push(
          totalHeader(`${root.label} Total`, root.field, [...root.path, 'Total']),
        );
        specs.push({
          kind: 'sub',
          sources,
          provided:
            colCount === 1
              ? providedCell(subRowsFor(root, groupIndex))
              : null,
        });
      }
    });
  }

  if (sheet.totals?.grandRow) {
    rowHeaders.push(
      totalHeader('Grand Total', rowLevels[0]?.field ?? ':Total', ['Grand Total']),
    );
    specs.push({
      kind: 'grand',
      sources: Array.from({ length: rowCount }, (_, index) => index),
      provided: colCount === 1 ? providedGrand : null,
    });
  }

  const outputCells: (Cell | null)[][] = [];
  for (const spec of specs) {
    if (spec.kind === 'base') {
      outputCells.push([...baseCells[spec.base!]!]);
    } else {
      outputCells.push(
        Array.from({ length: colCount }, (_, column) =>
          totalCell(spec.sources.map((row) => baseCells[row]![column]), spec.provided ?? null),
        ),
      );
    }
  }

  const colHeaders = colRoots.map(toHeader);
  if (sheet.totals?.grandColumn) {
    colHeaders.push(
      totalHeader('Grand Total', colLevels[0]?.field ?? ':Total', ['Grand Total']),
    );
    outputCells.forEach((row, index) => {
      const spec = specs[index]!;
      const provided = spec.kind === 'grand' || rowCount === 1 ? providedGrand : null;
      row.push(totalCell(row.slice(0, colCount), provided));
    });
  }

  const ct: Crosstab = {
    rowHeaders,
    colHeaders,
    rowDepth: rowLevels.length,
    colDepth: colLevels.length,
    cells: outputCells,
    rowLabels: rowLevels.map((level) => level.label),
    colLabels: colLevels.map((level) => level.label),
    flatRows: [],
  };
  ct.flatRows = flattenRows(ct);
  return ct;
}

function csvText(value: unknown): string {
  const string = value == null ? '' : String(value);
  return /[",\r\n]/.test(string) || /^\s|\s$/.test(string)
    ? `"${string.replace(/"/g, '""')}"`
    : string;
}

function cellText(cell: Cell | null): string {
  if (!cell || !cell.values.length) return '';
  if (cell.values.length === 1) return cell.values[0]!.value == null ? '' : String(cell.values[0]!.value);
  return cell.values
    .map((value) => `${value.name}: ${value.value == null ? '' : String(value.value)}`)
    .join('; ');
}

export function exportCsv(ct: Crosstab): string {
  let lines = headerLines(ct.colHeaders);
  const columnCount = Math.max(
    lines.length,
    ct.cells.reduce((max, row) => Math.max(max, row.length), 0),
  );
  if (lines.length < columnCount) {
    lines = [
      ...Array.from({ length: columnCount - lines.length }, () => ({ nodes: [] })),
      ...lines,
    ];
  }

  const output: string[][] = [];
  if (ct.colDepth > 0) {
    for (let level = 0; level < ct.colDepth; level += 1) {
      const prefix = ct.rowLabels.map((label) => (level === ct.colDepth - 1 ? label : ''));
      const labels = lines.map((line) =>
        line.total ? (level === 0 ? line.total.label : '') : line.nodes[level]?.label ?? '',
      );
      output.push([...prefix, ...labels]);
    }
  } else {
    output.push([
      ...ct.rowLabels,
      ...lines.map((line) => line.total?.label ?? line.nodes[line.nodes.length - 1]?.label ?? 'Value'),
    ]);
  }

  const rows = ct.flatRows.length ? ct.flatRows : flattenRows(ct);
  for (const entry of rows) {
    const headers = entry.isTotal
      ? [
          entry.headers[0]?.label ?? entry.path[0] ?? '',
          ...Array.from({ length: Math.max(0, ct.rowDepth - 1) }, () => ''),
        ]
      : Array.from({ length: ct.rowDepth }, (_, level) => entry.path[level] ?? '');
    output.push([...headers, ...entry.cells.map(cellText)]);
  }

  return output.map((row) => row.map(csvText).join(',')).join('\n');
}

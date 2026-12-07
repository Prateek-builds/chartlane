// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { dateTooltipFormat } from './dateTooltip';
import type { MarkTuple } from './tuples';
import { treemapSpec } from './vegaTreemap';
import { packedSpec } from './vegaPacked';
import { recalculatedReferenceLines } from './vegaRecalc';
import { categorical } from '../theme/palettes';
import type {
  Agg,
  FormatSpec,
  Pill,
  QueryColumn,
  QueryResult,
  SheetSpec,
} from '../types';
import { pillLabel } from '../types';
import { formatWithSpec } from '../formatSpec';
import { datePartLabelExpr, exactDateLabelExpr } from '../datePartLabel';
import { tableauVegaConfig } from '../theme/chartDefaults';
import { colorScaleFor, measureColorScale } from './vegaColor';
import {
  applyAxisSettings,
  applyReferenceLines,
} from './vegaAxes';
import { applyLabelText, applyMarkOptions, applyMarksCards, applyShowTooltips, applyTooltipText } from './vegaMarks';
import { applyTrendAndForecast } from './vegaTrend';
import { applyPageSeries } from './vegaPages';
import {
  applyDefaultTooltip,
  applyMeasureNamesOrder,
  applyPaneFormats,
  applyHeaderLabels,
  applyHiddenHeaders,
  applyWorksheetFont,
  applyHighlight,
  applyLookFixes,
} from './vegaLook';

type Spec = Record<string, any>;

const isDate = (c: QueryColumn) =>
  c.type === 'date' || c.type === 'datetime';
const continuousDate = (c: QueryColumn) => isDate(c) && !c.discrete;
const continuousMeasure = (c: QueryColumn) =>
  c.role === 'measure' && !c.discrete && !isDate(c);
const facetDimension = (c: QueryColumn) =>
  c.role === 'dimension' && c.discrete;
const last = (columns: QueryColumn[]): QueryColumn | null =>
  columns.length ? columns[columns.length - 1] : null;

/*
 * A continuous pill supplies the pane axis for its shelf. Without one, the
 * innermost discrete dimension supplies that axis. Every other discrete
 * dimension is an outer header, so no dimension silently disappears from the
 * view when a shelf also contains a measure or a continuous date.
 */
function shelfAxis(columns: QueryColumn[]): QueryColumn | null {
  const continuous = columns.filter((column) => !column.discrete);
  if (continuous.length) return last(continuous);

  // A measure is still axis-capable when an older or incomplete query result
  // does not carry its continuous flag. Prefer the innermost axis-capable pill
  // over an earlier dimension so that the dimension remains an outer header.
  const axisCandidates = columns.filter(
    (column) => facetDimension(column) || column.role === 'measure',
  );
  return last(axisCandidates) ?? last(columns);
}

function splitShelf(columns: QueryColumn[]): {
  inner: QueryColumn[];
  facets: QueryColumn[];
} {
  const axis = shelfAxis(columns);
  const facets = columns.filter(
    (column) => facetDimension(column) && column !== axis,
  );
  return {
    inner: columns.filter((column) => !facets.includes(column)),
    facets,
  };
}

function effectiveMark(sheet: SheetSpec, axes: QueryColumn[]): string {
  if (sheet.marks.type !== 'automatic') return sheet.marks.type;

  const measures = axes.filter((c) => c.role === 'measure');

  // Tableau: a date (discrete or continuous) on Columns or Rows with a measure
  // on the other axis draws a line; dates on Colour/Detail stay bars.
  // Only when the INNERMOST dimension of the axis shelf is a date: YEAR(Order Date) then
  // Category on Columns is a bar chart (the innermost one is not a date).
  const isMeasurePill = (pill: Pill) => pill.agg !== 'NONE' && !pill.discrete && pill.date == null;
  const measureShelf = sheet.rows.some(isMeasurePill) ? 'rows' : sheet.columns.some(isMeasurePill) ? 'columns' : null;
  const axisPills = measureShelf === 'rows' ? sheet.columns : measureShelf === 'columns' ? sheet.rows : [...sheet.rows, ...sheet.columns];
  const innermost = [...axisPills].reverse().find((pill) => !isMeasurePill(pill));
  const innermostIsDate =
    innermost?.date != null ||
    (innermost !== undefined ? axes.some((c) => continuousDate(c) && c.field === innermost.field) : axes.some(continuousDate));
  if (innermostIsDate && measures.length) return 'line';
  if (
    axes.some((c) => c.role === 'dimension' && !continuousDate(c)) &&
    measures.length
  ) {
    return 'bar';
  }
  if (axes.filter(continuousMeasure).length >= 2) return 'circle';
  // Only a measure on the axes (one bar, stacked when a dimension, Measure Names or a date is on Colour).
  if (measures.length && !axes.some((c) => c.role === 'dimension')) {
    return 'bar';
  }
  return 'text';
}

function vegaType(c: QueryColumn): string {
  if (isDate(c)) return c.discrete ? 'ordinal' : 'temporal';
  if (c.role === 'measure' && !c.discrete) return 'quantitative';
  if (
    (c.type === 'integer' || c.type === 'real') &&
    (c.role === 'dimension' || c.discrete)
  ) {
    return 'ordinal';
  }
  return 'nominal';
}

function findColumn(
  result: QueryResult,
  pill: Pill | null,
  shelf?: string,
): QueryColumn | null {
  if (!pill) return null;
  const candidates = shelf
    ? result.columns.filter((c) => c.shelf === shelf)
    : [];
  const exact = (c: QueryColumn) =>
    c.field === pill.field && c.agg === pill.agg;

  return (
    candidates.find(exact) ??
    candidates.find((c) => c.field === pill.field) ??
    (candidates.length === 1 ? candidates[0] : null) ??
    result.columns.find(exact) ??
    result.columns.find((c) => c.field === pill.field) ??
    null
  );
}

function pillColumns(
  result: QueryResult,
  pills: Pill[],
  shelf: string,
): QueryColumn[] {
  const columns: QueryColumn[] = [];
  for (const pill of pills) {
    const column = findColumn(result, pill, shelf);
    if (column && !columns.some((c) => c.key === column.key)) {
      columns.push(column);
    }
  }
  return columns;
}

type ShelfName = 'rows' | 'columns';

interface ShelfMatch {
  column: QueryColumn;
  pill: Pill;
}

/*
 * The sheet defines shelf order and whether a pill is blue or green. Normally
 * the query columns carry exactly the same information, but matching the sheet
 * pills here also makes spec generation robust to results whose columns are in
 * query order rather than shelf order. The sheet's discrete flag is copied onto
 * the column so a green pill cannot accidentally become a facet header.
 */
function matchShelfColumn(
  result: QueryResult,
  pill: Pill,
  shelf: ShelfName,
  excluded: Set<string>,
): QueryColumn | null {
  const available = result.columns.filter(
    (column) => !excluded.has(column.key),
  );
  const onShelf = available.filter((column) => column.shelf === shelf);
  const exact = (column: QueryColumn) =>
    column.field === pill.field && column.agg === pill.agg;
  const sameField = (column: QueryColumn) => column.field === pill.field;

  return (
    onShelf.find(exact) ??
    onShelf.find(sameField) ??
    available.find(exact) ??
    available.find(sameField) ??
    null
  );
}

function matchShelf(
  result: QueryResult,
  pills: Pill[],
  shelf: ShelfName,
): ShelfMatch[] {
  const matches: ShelfMatch[] = [];
  const claimed = new Set<string>();

  for (const pill of pills) {
    const column = matchShelfColumn(result, pill, shelf, claimed);
    if (!column) continue;
    claimed.add(column.key);
    matches.push({ column, pill });
  }
  return matches;
}

function materializeShelf(
  matches: ShelfMatch[],
  shelf: ShelfName,
): QueryColumn[] {
  return matches.map(({ column, pill }) => {
    if (column.shelf === shelf && column.discrete === pill.discrete) {
      return column;
    }
    return { ...column, shelf, discrete: pill.discrete };
  });
}

function shelfLayout(
  sheet: SheetSpec,
  result: QueryResult,
): { rows: QueryColumn[]; columns: QueryColumn[] } {
  const rowMatches = matchShelf(result, sheet.rows, 'rows');
  const columnMatches = matchShelf(result, sheet.columns, 'columns');
  const rows = materializeShelf(rowMatches, 'rows');
  const columns = materializeShelf(columnMatches, 'columns');

  const rowKeys = new Set(rows.map((column) => column.key));
  const columnKeys = new Set(columns.map((column) => column.key));
  const rowClaims = new Set(
    rowMatches.map(({ column }) => column.key),
  );
  const columnClaims = new Set(
    columnMatches.map(({ column }) => column.key),
  );

  // Preserve query-only shelf columns, such as generated Measure Values
  // columns, without retaining a column that the sheet places on the opposite
  // shelf.
  for (const column of result.columns) {
    if (
      column.shelf === 'rows' &&
      !rowKeys.has(column.key) &&
      !columnClaims.has(column.key)
    ) {
      rows.push(column);
      rowKeys.add(column.key);
    } else if (
      column.shelf === 'columns' &&
      !columnKeys.has(column.key) &&
      !rowClaims.has(column.key)
    ) {
      columns.push(column);
      columnKeys.add(column.key);
    }
  }

  return { rows, columns };
}

function aggregateOp(agg: Agg): string {
  const ops: Record<string, string> = {
    SUM: 'sum',
    AVG: 'mean',
    MIN: 'min',
    MAX: 'max',
    COUNT: 'count',
    COUNTD: 'distinct',
    MEDIAN: 'median',
    ATTR: 'min',
    NONE: 'sum',
  };
  return ops[agg] ?? 'sum';
}

/** Dimensions before `field` on the same shelf: its parents. */
function hasParentDimension(sheet: SheetSpec, field: string): boolean {
  for (const shelf of [sheet.rows, sheet.columns]) {
    const index = shelf.findIndex((pill) => pill.field === field);
    if (index > 0) return shelf.slice(0, index).some((pill) => pill.discrete && pill.agg === 'NONE');
  }
  return false;
}

/** A sort whose order differs per parent member: only the engine's row order is right, on an independent scale per pane. */
export function engineOrdered(sheet: SheetSpec, sort: SheetSpec['sort'][number]): boolean {
  if (sort.by === 'manual') return Boolean(sort.orders && Object.keys(sort.orders).length);
  return sort.by === 'field' && sort.nested !== false && hasParentDimension(sheet, sort.field);
}

/** A measure's axis over ALL pages (Pages with several measures): the pane keeps one range from page to page. */
function pageScale(def: Spec, key: string, sheet: SheetSpec, type: string): Spec {
  const range = sheet.pageExtents?.[key];
  if (!range || def.scale?.domain) return def;
  const low = type === 'bar' || type === 'area' ? Math.min(0, range[0]) : range[0];
  return { ...def, scale: { ...(def.scale ?? {}), domain: [low, range[1]], nice: true } };
}

const GRAND_TOTAL = 'Grand Total';

/** The engine's grand total row as one more mark under a "Grand Total" header, for charts with a single dimension axis. */
function grandTotalRows(
  sheet: SheetSpec,
  result: QueryResult,
  type: string,
): { dimKey: string; rows: Spec[] } | null {
  if (!(sheet.totals.grandRow || sheet.totals.grandColumn)) return null;
  const grand = result.totals?.grand ?? [];
  if (grand.length === 0 || (type !== 'bar' && type !== 'circle' && type !== 'square')) return null;
  const axis = result.columns.filter((c) => c.shelf === 'rows' || c.shelf === 'columns');
  const dimensions = axis.filter((c) => c.role === 'dimension');
  const others = result.columns.filter((c) => c.shelf !== 'rows' && c.shelf !== 'columns' && c.role === 'dimension' && c.shelf !== 'tooltip');
  if (dimensions.length !== 1 || others.length > 0) return null;
  const dimKey = dimensions[0]!.key;
  const rows = grand.map((totalRow) => {
    const row: Spec = {};
    result.columns.forEach((column, index) => {
      row[column.key] = column.key === dimKey ? GRAND_TOTAL : (totalRow[index] ?? null);
    });
    return row;
  });
  return { dimKey, rows };
}

function sortFor(
  sheet: SheetSpec,
  result: QueryResult,
  column: QueryColumn,
): any {
  const sort = sheet.sort.find(
    (s) =>
      s.field === column.field ||
      s.field === column.name ||
      s.field === column.key,
  );
  if (!sort) return undefined;

  // The engine ordered the rows within each parent (manual orders per parent, nested sort): keep that order, per pane.
  if (engineOrdered(sheet, sort)) return null;

  const direction = sort.direction === 'desc' ? 'descending' : 'ascending';
  if (sort.by === 'manual' && sort.order.length) return [...sort.order];

  if (sort.by === 'field' && sort.pill) {
    const by = findColumn(result, sort.pill);
    if (by && by.key !== column.key) {
      return {
        field: by.key,
        op: aggregateOp(sort.pill.agg),
        order: direction,
      };
    }
  }
  return direction;
}

/*
 * Sheet formats are normally keyed by field, but aggregated pills can also be
 * keyed by their display label. Checking both forms lets the same user-format
 * lookup guard labels and axes from accidentally using an engine hint.
 */
function sheetFormatFor(
  column: QueryColumn,
  sheet: SheetSpec,
  pill: Pill | null = null,
): FormatSpec | undefined {
  const keys = [
    pill?.field,
    pill ? pillLabel(pill) : undefined,
    column.field,
    column.name,
    column.key,
  ];

  for (const key of keys) {
    if (!key) continue;
    const format = sheet.format[key];
    if (format) return format;
  }
  return undefined;
}

/* Convert the simple engine number hints to Vega's d3-format syntax. */
function d3FormatForHint(
  spec: FormatSpec | null | undefined,
): string | null {
  if (!spec) return null;

  const requested = spec.decimals;
  const decimals =
    typeof requested === 'number' && Number.isFinite(requested)
      ? Math.max(0, Math.min(20, Math.trunc(requested)))
      : null;

  if (spec.number === 'percent') return `.${decimals ?? 1}%`;
  if (spec.number === 'number') return `,.${decimals ?? 0}f`;
  if (spec.number === 'currency') return `$,.${decimals ?? 0}f`;
  return null;
}

type AxisDatePart = 'year' | 'quarter' | 'month';

/*
 * Continuous date-part pills need an explicit tick interval. In particular,
 * Vega otherwise inserts quarter-month ticks between the ticks on a YEAR axis.
 * Match both the field and the engine's column label so two different date
 * parts of the same field cannot accidentally share these axis settings.
 *
 * A continuous year truncation can have either the field itself or
 * YEAR(field) as its display label, depending on the engine and pill version,
 * so accept pillLabel as well as the explicit date-part column name.
 */
function axisDatePart(
  column: QueryColumn,
  sheet: SheetSpec,
): AxisDatePart | null {
  for (const pill of [...sheet.rows, ...sheet.columns]) {
    const date = pill.date;
    if (
      !date ||
      pill.discrete ||
      pill.field !== column.field ||
      (date.part !== 'year' &&
        date.part !== 'quarter' &&
        date.part !== 'month')
    ) {
      continue;
    }

    const datePartName = `${date.part.toUpperCase()}(${pill.field})`;
    if (
      column.name === pillLabel(pill) ||
      column.name === datePartName
    ) {
      return date.part;
    }
  }
  return null;
}

function discreteDatePartFor(
  column: QueryColumn,
  sheet: SheetSpec,
): string | null {
  for (const pill of [...sheet.rows, ...sheet.columns]) {
    const date = pill.date;
    if (!date || !pill.discrete || date.mode !== 'part') continue;
    if (pill.field !== column.field) continue;
    if (
      column.name === pillLabel(pill) ||
      column.name === `${date.part.toUpperCase()}(${pill.field})`
    ) {
      return date.part;
    }
  }
  return null;
}

function exactDatePartFor(column: QueryColumn, sheet: SheetSpec): string | null {
  for (const pill of [...sheet.rows, ...sheet.columns]) {
    const date = pill.date;
    if (!date || !pill.discrete || date.mode !== 'trunc') continue;
    if (pill.field !== column.field) continue;
    if (column.name === pillLabel(pill) || column.name === `${date.part.toUpperCase()}(${pill.field})`) {
      return date.part;
    }
  }
  return null;
}

/**
 * Automatic number format of a measure axis: SI abbreviations (K, M, G) only
 * for big values; small values print as plain decimals, never milli or micro
 * prefixes (an "m" tick reads as million to analysts).
 */
export function autoAxisFormat(column: QueryColumn, result: QueryResult): string {
  const index = result.columns.indexOf(column);
  let max = 0;
  for (const row of result.rows) {
    const value = Number(row[index]);
    if (Number.isFinite(value)) max = Math.max(max, Math.abs(value));
  }
  if (max >= 1000) return ',.3~s';
  if (max >= 100) return ',.0f';
  if (max >= 10) return ',.1~f';
  if (max >= 1) return ',.2~f';
  if (max === 0) return ',.0f';
  // Tick steps are about max/5: decimals follow the magnitude, one more when the leading digit is small.
  const exponent = Math.floor(Math.log10(max));
  const mantissa = max / 10 ** exponent;
  const decimals = Math.min(6, -exponent + (mantissa <= 1.5 ? 1 : 0));
  return `.${decimals}f`;
}

function axisDef(
  column: QueryColumn,
  sheet: SheetSpec,
  result: QueryResult,
): Spec {
  const def: Spec = {
    field: column.key,
    type: vegaType(column),
    title: column.name,
    axis: { title: column.name },
  };
  // A Rank axis counts whole positions: integer ticks, never 0 0 0 1 1 1.
  const rankPill = [...sheet.rows, ...sheet.columns].find((pill) => pill.tableCalc?.type === 'rank' && pillLabel(pill) === column.name);
  if (rankPill && continuousMeasure(column)) {
    def.axis.format = 'd';
    def.axis.tickMinStep = 1;
  }
  if (continuousMeasure(column) && !rankPill) {
    const userFormat = sheetFormatFor(column, sheet);
    const hintedFormat = d3FormatForHint(userFormat ?? column.format);
    def.axis.format = hintedFormat ?? autoAxisFormat(column, result);
  }

  // Discrete date parts print like Tableau: Q1, January, Sunday, Week 11.
  const labelPart = discreteDatePartFor(column, sheet);
  const labelExpr = labelPart ? datePartLabelExpr(labelPart) : null;
  if (labelExpr) def.axis.labelExpr = labelExpr;
  const exactPart = exactDatePartFor(column, sheet);
  const exactExpr = exactPart ? exactDateLabelExpr(exactPart) : null;
  if (exactExpr) def.axis.labelExpr = exactExpr;

  const datePart = axisDatePart(column, sheet);
  if (datePart && def.type === 'temporal') {
    if (datePart === 'year') {
      def.axis.format = '%Y';
      def.axis.tickCount = 'year';
    } else {
      // Quarter values are quarter-start dates, so the month label also
      // identifies the quarter without adding a separate quarter formatter.
      def.axis.format = '%b %Y';
      def.axis.tickCount = datePart;
    }
  } else if (datePart === 'year' && def.type === 'quantitative') {
    // Some engines return YEAR(field) as an integer measure. Keep whole-year
    // steps and use d3's integer format rather than labels such as "2,024".
    def.axis.format = 'd';
    def.axis.tickMinStep = 1;
  }

  // A histogram's bins touch: no gap between neighbouring bars.
  if (column.name.endsWith(' (bin)')) def.scale = { ...(def.scale ?? {}), paddingInner: 0.02, paddingOuter: 0 };

  const sort = sortFor(sheet, result, column);
  if (sort !== undefined) def.sort = sort;
  // A sort by a measure is resolved here into an explicit domain. Layered charts (bars plus labels) draw the
  // axis from several layers, and Vega-Lite drops a sort that the layers do not all agree on.
  if (sort !== undefined && sort !== null && typeof sort === 'object' && !Array.isArray(sort) && typeof (sort as { field?: unknown }).field === 'string') {
    const by = sort as { field: string; op: string; order: string };
    const at = result.columns.indexOf(column);
    const byAt = result.columns.findIndex((c) => c.key === by.field);
    if (at >= 0 && byAt >= 0) {
      const groups = new Map<string, number[]>();
      const original = new Map<string, unknown>();
      for (const row of result.rows) {
        const key = String(row[at]);
        if (!original.has(key)) original.set(key, row[at]);
        const v = Number(row[byAt]);
        if (!Number.isFinite(v)) continue;
        groups.set(key, [...(groups.get(key) ?? []), v]);
      }
      const reduce = (values: number[]): number => {
        switch (by.op) {
          case 'mean': return values.reduce((a, b) => a + b, 0) / values.length;
          case 'min': return Math.min(...values);
          case 'max': return Math.max(...values);
          case 'median': { const v = [...values].sort((a, b) => a - b); const m = Math.floor(v.length / 2); return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2; }
          case 'count': return values.length;
          default: return values.reduce((a, b) => a + b, 0);
        }
      };
      const domain = [...groups.entries()].map(([k, v]) => [k, reduce(v)] as const).sort((a, b) => (by.order === 'descending' ? b[1] - a[1] : a[1] - b[1])).map(([k]) => original.get(k));
      // Members the measure has no value for keep their place at the end.
      for (const row of result.rows) if (!groups.has(String(row[at])) && !original.has('\u0000' + String(row[at]))) { original.set('\u0000' + String(row[at]), 1); domain.push(row[at]); }
      def.scale = { ...(def.scale ?? {}), domain };
      delete def.sort;
    }
  }

  // Show Missing Values: keep a slot for every period the query returned, even
  // when its measure is empty (Vega-Lite would otherwise drop the bar's category).
  const missing = sheet.showMissing ?? [];
  if (missing.length && sort === undefined && def.type !== 'quantitative') {
    if (missing.includes(column.name) && column.discrete) {
      const index = result.columns.indexOf(column);
      const seen = new Set<string>();
      for (const row of result.rows) {
        const value = row[index];
        if (value != null) seen.add(String(value));
      }
      def.scale = { ...(def.scale ?? {}), domain: [...seen].sort() };
    }
  }
  return def;
}

function combinedMeasureDef(
  column: QueryColumn,
  sheet: SheetSpec,
  result: QueryResult,
): Spec {
  const def = axisDef(column, sheet, result);
  return {
    ...def,
    title: 'Value',
    axis: { ...(def.axis ?? {}), title: 'Value' },
  };
}

function facetDef(
  column: QueryColumn,
  sheet: SheetSpec,
  result: QueryResult,
): Spec {
  const def: Spec = {
    field: column.key,
    type: vegaType(column),
    title: column.name,
    header: { title: column.name },
  };
  const sort = sortFor(sheet, result, column);
  if (sort !== undefined) def.sort = sort;
  return def;
}

function fieldDef(column: QueryColumn, forceMeasure = false): Spec {
  return {
    field: column.key,
    type:
      forceMeasure && column.role === 'measure'
        ? 'quantitative'
        : vegaType(column),
    title: column.name,
  };
}

function labelPill(sheet: SheetSpec, column: QueryColumn): Pill | null {
  return (
    sheet.marks.label.find(
      (p) => p.field === column.field && p.agg === column.agg,
    ) ??
    sheet.marks.label.find((p) => p.field === column.field) ??
    null
  );
}

const RICH_LABEL_FORMAT_KEYS = [
  'tableau',
  'units',
  'prefix',
  'suffix',
  'negative',
  'null',
  'date',
] as const;

function richLabelFormat(
  column: QueryColumn,
  sheet: SheetSpec,
  pill: Pill,
): FormatSpec | null {
  const spec =
    sheetFormatFor(column, sheet, pill) ??
    (column.role === 'measure' ? column.format : undefined);
  if (!spec) return null;

  const rich = RICH_LABEL_FORMAT_KEYS.some(
    (key) => spec[key] !== undefined && spec[key] !== null,
  );
  return rich ? spec : null;
}

function labelFieldDef(column: QueryColumn, sheet: SheetSpec): Spec {
  const def = fieldDef(column);
  const pill = labelPill(sheet, column);
  if (!pill) return def;

  if (richLabelFormat(column, sheet, pill)) {
    return {
      ...def,
      field: `${column.key}__fmt`,
      type: 'nominal',
    };
  }

  const configured = sheetFormatFor(column, sheet, pill);
  const hintedFormat =
    !configured && column.role === 'measure'
      ? d3FormatForHint(column.format)
      : null;

  let format: string | undefined;
  const configuredFormat = d3FormatForHint(configured);
  if (configuredFormat) format = configuredFormat;
  else if (pill.tableCalc?.type === 'percent_of_total') format = '.1%';
  else if (pill.tableCalc) format = '~s';
  else if (hintedFormat) format = hintedFormat;
  else if (pill.agg !== 'NONE') format = ',.0f';
  else if (column.role === 'measure') format = '~s';

  if (format) {
    def.format = format;
    def.formatType = 'number';
  }
  return def;
}

function markDef(type: string): Spec {
  switch (type) {
    case 'pie':
      return { type: 'arc' };
    case 'square':
      return { type: 'rect' };
    case 'shape':
      return { type: 'point', filled: true };
    case 'gantt':
      return { type: 'bar' };
    case 'map':
      return { type: 'circle' };
    default:
      return { type };
  }
}

function colorLegend(type: string, color: QueryColumn): Spec {
  if (type === 'line' || type === 'area') {
    return {
      title: color.name,
      symbolType: 'stroke',
      symbolStrokeWidth: 3,
    };
  }

  // Keep the existing filled square symbols for bars, circles, and other
  // marks. Leaving the fill unset keeps it driven by the colour scale.
  return { title: color.name };
}

function applyStack(
  encoding: Spec,
  type: string,
  color: QueryColumn | null,
  details: QueryColumn[],
  facets: QueryColumn[],
): void {
  if (type !== 'bar') return;
  const channel =
    encoding.y?.type === 'quantitative'
      ? 'y'
      : encoding.x?.type === 'quantitative'
        ? 'x'
        : null;
  if (!channel) return;

  const dimensions: QueryColumn[] = [];
  if (color && color.role === 'dimension') dimensions.push(color);
  for (const detail of details) {
    if (detail.role === 'dimension') dimensions.push(detail);
  }
  if (!dimensions.length) return;

  // A colour/detail dimension that is also the discrete axis of the bars
  // (one bar per member, coloured by that member) does not create a stack.
  const isAxis = (column: QueryColumn) =>
    (['x', 'y'] as const).some(
      (axis) =>
        axis !== channel &&
        (encoding[axis]?.field === column.key ||
          (encoding[axis]?.title === column.name &&
            encoding[axis]?.type !== 'quantitative')),
    );
  const isFacet = (column: QueryColumn) =>
    isAxis(column) ||
    facets.some(
      (facet) =>
        facet.key === column.key ||
        (facet.field === column.field && facet.name === column.name),
    );

  // A facet dimension is constant inside a pane and must never combine bars
  // across panes. Only a non-facet Color/Detail dimension creates a stack.
  encoding[channel].stack = dimensions.some((column) => !isFacet(column))
    ? 'zero'
    : null;
}

function labelEncoding(base: Spec, text: Spec): Spec {
  const encoding: Spec = { ...base, text };
  for (const channel of ['size', 'shape', 'tooltip']) {
    delete encoding[channel];
  }
  for (const channel of ['x', 'y']) {
    if (encoding[channel]) {
      encoding[channel] = { ...encoding[channel] };
      delete encoding[channel].stack;
      // The bar layer already sorts the shared axis; a second, differently-sourced sort would fight it.
      if (encoding[channel].type !== 'quantitative') delete encoding[channel].sort;
    }
  }
  return encoding;
}

function barLabelChannel(encoding: Spec): 'x' | 'y' | null {
  if (encoding.y?.type === 'quantitative') return 'y';
  if (encoding.x?.type === 'quantitative') return 'x';
  return null;
}

function labelMark(type: string, encoding: Spec): Spec {
  const mark: Spec = { type: 'text' };
  if (type !== 'bar') return mark;

  const channel = barLabelChannel(encoding);
  if (!channel) return mark;

  const measure = encoding[channel];
  if (measure.stack === 'zero') {
    return {
      ...mark,
      align: 'center',
      baseline: 'middle',
      color: '#ffffff',
    };
  }

  const negativeTest = `datum[${JSON.stringify(measure.field)}] < 0`;
  const outsideForSign = (
    positive: string | number,
    negative: string | number,
  ): Spec => ({
    expr: `${negativeTest} ? ${JSON.stringify(negative)} : ${JSON.stringify(positive)}`,
  });

  if (channel === 'x') {
    return {
      ...mark,
      align: outsideForSign('left', 'right'),
      baseline: 'middle',
      dx: outsideForSign(4, -4),
    };
  }

  return {
    ...mark,
    align: 'center',
    baseline: outsideForSign('bottom', 'top'),
    dy: outsideForSign(-4, 4),
  };
}

function labelLayer(type: string, base: Spec, text: Spec): Spec {
  const encoding = labelEncoding(base, text);
  const channel = type === 'bar' ? barLabelChannel(base) : null;
  const stacked = channel !== null && base[channel]?.stack === 'zero';

  if (stacked) {
    // An inherited color field encoding would take precedence over mark.color.
    encoding.color = { value: '#ffffff' };
  }

  const layer: Spec = {
    mark: labelMark(type, base),
    encoding,
  };

  if (stacked && channel) {
    // Centre each label in its own stacked segment: compute the segment's start and end
    // with the same grouping as the bar, then label its midpoint.
    const other = channel === 'x' ? 'y' : 'x';
    const groupby = [base[other]?.field].filter((f): f is string => typeof f === 'string');
    const colorField = base.color?.field;
    layer.transform = [
      {
        stack: base[channel].field,
        groupby,
        ...(typeof colorField === 'string' ? { sort: [{ field: colorField, order: 'descending' }] } : {}),
        as: ['__lab0', '__lab1'],
      },
      { calculate: '(datum.__lab0 + datum.__lab1) / 2', as: '__labmid' },
    ];
    encoding[channel] = { ...encoding[channel], field: '__labmid', type: 'quantitative' };
  }

  return layer;
}

/**
 * A continuous pill before a discrete one on one shelf (Rows = SUM(Sales),
 * City) is drawn as if the discrete pill were outermost, like Tableau: the
 * discrete pills become the headers and the measure keeps its axis.
 */
function discreteFirst(sheet: SheetSpec): SheetSpec {
  const reorder = (pills: Pill[]): Pill[] => {
    const isMeasure = (pill: Pill) => !pill.discrete && pill.agg !== 'NONE';
    const firstMeasure = pills.findIndex(isMeasure);
    if (firstMeasure < 0) return pills;
    const discreteAfter = pills.slice(firstMeasure).some((pill) => pill.discrete);
    if (!discreteAfter) return pills;
    return [
      ...pills.filter((pill) => pill.discrete),
      ...pills.filter((pill) => !pill.discrete),
    ];
  };
  const rows = reorder(sheet.rows);
  const columns = reorder(sheet.columns);
  return rows === sheet.rows && columns === sheet.columns
    ? sheet
    : { ...sheet, rows, columns };
}

export function buildVegaSpec(
  sheetInput: SheetSpec,
  result: QueryResult,
  opts: {
    width?: number;
    height?: number;
    selection?: boolean;
    legend?: boolean;
    highlight?: string[];
    highlightTuples?: MarkTuple[];
  } = {},
): object {
  const sheet = discreteFirst(sheetInput);
  const shelves = shelfLayout(sheet, result);
  const type = effectiveMark(sheet, [...shelves.rows, ...shelves.columns]);
  const labels = pillColumns(result, sheet.marks.label, 'label');
  const richLabelFormats = new Map<string, FormatSpec>();
  for (const column of labels) {
    const pill = labelPill(sheet, column);
    const format = pill ? richLabelFormat(column, sheet, pill) : null;
    if (format) richLabelFormats.set(column.key, format);
  }

  const hasCellLines = (sheet.referenceLines ?? []).some((line) => line.scope === 'cell');
  const values: Spec[] = result.rows.map((row, rowIndex) => {
    // __row lets a cell-scoped reference line (bullet target) pick its own mark.
    const value: Spec = hasCellLines ? { __row: rowIndex } : {};
    result.columns.forEach((column, index) => {
      const raw = row[index] ?? null;
      value[column.key] = raw;
      const format = richLabelFormats.get(column.key);
      if (format) {
        value[`${column.key}__fmt`] = formatWithSpec(raw, format);
      }
    });
    return value;
  });

  // Grand Total column on a bar / circle chart with one dimension on an axis (Totals on): one more mark at the end.
  const grandTotal = grandTotalRows(sheet, result, type);
  if (grandTotal) values.push(...grandTotal.rows);

  const color = findColumn(result, sheet.marks.color, 'color');
  const size = findColumn(result, sheet.marks.size, 'size');
  const shape = findColumn(result, sheet.marks.shape, 'shape');
  const details = pillColumns(result, sheet.marks.detail, 'detail');
  const tooltips = pillColumns(result, sheet.marks.tooltip, 'tooltip');
  let angle = findColumn(result, sheet.marks.angle);
  if (!angle && type === 'pie') {
    angle = result.columns.find((c) => c.role === 'measure') ?? null;
  }

  if ((sheet.marks.layout === 'treemap' || sheet.marks.layout === 'packed') && size) {
    const labelOf = (row: QueryResult['rows'][number]) =>
      details.map((c) => String(row[result.columns.indexOf(c)] ?? '')).join(' / ');
    const items = result.rows.map((row) => {
      const tooltip: Record<string, unknown> = {};
      for (const c of [...details, size, ...(color ? [color] : [])]) {
        tooltip[c.name] = row[result.columns.indexOf(c)] ?? null;
      }
      return {
        label: labelOf(row),
        value: Math.abs(Number(row[result.columns.indexOf(size)] ?? 0)),
        color: color ? row[result.columns.indexOf(color)] ?? null : labelOf(row),
        tooltip,
      };
    });
    return (sheet.marks.layout === 'packed' ? packedSpec : treemapSpec)(items, opts.width ?? 800, opts.height ?? 480, color?.role === 'measure', color ? (colorScaleFor(sheet.marks.colorPalette, color.role) as { range?: unknown; type?: string }) : {});
  }

  const common: Spec = {};
  if (color) {
    common.color = fieldDef(color, true);
    common.color.legend = colorLegend(type, color);
    common.color.scale = colorScaleFor(sheet.marks.colorPalette, color.role);
    // A measure that crosses zero reads as a diverging orange-blue ramp centred on 0, like Tableau (an explicit palette wins).
    if (color.role === 'measure' && (sheet.marks.colorPalette === undefined || sheet.marks.colorPalette === null)) {
      const at = result.columns.indexOf(color);
      const values = result.rows.map((row) => row[at]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      if (values.length && Math.min(...values) < 0 && Math.max(...values) > 0) {
        common.color.scale = measureColorScale({ type: 'diverging', center: 0 } as import('../types').PaletteSpec);
      }
    }
    const map = sheet.marks.colorMap;
    if (map && Object.keys(map).length && color.role === 'dimension') {
      // Per-member colours: an explicit domain and range, palette colours for the rest.
      const index = result.columns.indexOf(color);
      const domain = [...new Set(result.rows.map((row) => row[index]).filter((v) => v != null).map(String))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      const base = (common.color.scale as { range?: string[] }).range ?? categorical();
      common.color.scale = {
        ...common.color.scale,
        domain,
        range: domain.map((member, i) => map[member] ?? base[i % base.length]),
      };
    }
  }
  if (size && type !== 'gantt') common.size = fieldDef(size, true);
  if (shape) {
    common.shape = fieldDef(shape);
    const palette = sheet.marks.shapePalette;
    if (palette && Object.keys(palette).length) {
      common.shape.scale = {
        domain: Object.keys(palette),
        range: Object.values(palette),
      };
    }
  }
  if (type === 'pie' && angle) {
    common.theta = {
      field: angle.key,
      type: 'quantitative',
      title: angle.name,
    };
  }
  // A box plot summarises the records of each member: the record key on Detail only supplies the rows, it must not split the boxes.
  // Path card: the points of a line are connected in the order of this field.
  // The engine returns the path dimensions on the 'path' shelf, with result.path naming them in order.
  const pathIndex = result.path?.columns?.[0];
  const pathColumn = type === 'line' ? (pathIndex !== undefined ? result.columns[pathIndex] ?? null : findColumn(result, sheet.marks.path ?? null, 'path') ?? findColumn(result, sheet.marks.path ?? null)) : null;
  if (pathColumn) common.order = { field: pathColumn.key, type: pathColumn.role === 'measure' ? 'quantitative' : vegaType(pathColumn) === 'temporal' ? 'temporal' : 'ordinal' };
  if (details.length && sheet.marks.layout !== 'boxplot') {
    common.detail = details.map((column) => fieldDef(column));
  }
  if (tooltips.length) {
    common.tooltip = tooltips.map((column) => {
      const def = fieldDef(column);
      // The Tooltip card shows exact dates formatted, like the default tooltip.
      const dateFormat = dateTooltipFormat(column, sheet);
      if (dateFormat) {
        def.type = 'temporal';
        def.format = dateFormat;
      }
      return def;
    });
  }
  if (type === 'text') {
    const textColumn =
      labels[0] ??
      result.columns.find((c) => c.role === 'measure') ??
      result.columns[0];
    common.text = textColumn
      ? labelFieldDef(textColumn, sheet)
      : { value: '' };
  }

  if (opts.legend === false) {
    // Suppress explicit legends and legends Vega-Lite would create implicitly.
    for (const channel of ['color', 'size', 'shape', 'opacity']) {
      if (common[channel]) common[channel].legend = null;
    }
  }

  const rowColumns = shelves.rows;
  const columnColumns = shelves.columns;
  const rowSplit = splitShelf(rowColumns);
  const columnSplit = splitShelf(columnColumns);
  const innerRows = rowSplit.inner;
  let innerColumns = columnSplit.inner;
  const facetRows = [...rowSplit.facets];
  const facetColumns = [...columnSplit.facets];

  /*
   * Preserve the small-multiple grid when outer row headers are paired with a
   * lone discrete column shelf. That column supplies the column header rather
   * than disappearing from the grid layout. Once promoted to a header it must
   * also leave the inner shelf, otherwise it would incorrectly be encoded as
   * both a facet and an in-pane axis.
   */
  const columnPaneAxis = shelfAxis(innerColumns);
  if (
    facetRows.length &&
    !facetColumns.length &&
    columnColumns.length === 1 &&
    columnPaneAxis &&
    facetDimension(columnPaneAxis)
  ) {
    facetColumns.push(columnPaneAxis);
    innerColumns = innerColumns.filter(
      (column) => column.key !== columnPaneAxis.key,
    );
  }

  const facetDimensions = [...facetRows, ...facetColumns];

  // Size gives each bar's length: in days when the start is a date, in axis units otherwise.
  // The start is the continuous axis: Columns (a timeline) or Rows (a waterfall of running totals).
  let ganttEnd: string | null = null;
  let ganttChannel: 'x' | 'y' = 'x';
  let ganttDomain: [string, string] | null = null;
  if (type === 'gantt') {
    let start = shelfAxis(innerColumns);
    const rowStart = shelfAxis(innerRows);
    if ((!start || start.discrete) && rowStart && !rowStart.discrete) {
      start = rowStart;
      ganttChannel = 'y';
    }
    // A discrete start (a header per member) has no axis to measure a length on: the bars keep the full cell.
    if (start && size && size.role === 'measure' && !start.discrete) {
      ganttEnd = `${start.key}__end`;
      const dateStart = isDate(start);
      const starts: number[] = [];
      for (const value of values) {
        const duration = Number(value[size.key]);
        const rawStart = value[start.key];
        if (!Number.isFinite(duration) || rawStart === null) {
          value[ganttEnd] = null;
        } else if (dateStart) {
          const time = Date.parse(String(rawStart));
          if (Number.isFinite(time)) starts.push(time);
          value[ganttEnd] = Number.isFinite(time)
            ? new Date(time + duration * 86400000).toISOString()
            : null;
        } else {
          const numericStart = Number(rawStart);
          value[ganttEnd] = Number.isFinite(numericStart)
            ? numericStart + duration
            : null;
        }
      }
      if (dateStart && starts.length) {
        // The axis is the date range plus a short tail: a Size in the millions (Sales read as days) must not stretch it
        // to the year 7483 and pile every bar on the first date. Longer bars are cut at the edge.
        const first = Math.min(...starts);
        const last = Math.max(...starts);
        const tail = Math.max(31 * 86400000, (last - first) * 0.1);
        const upper = last + tail;
        // Lengths that cannot fit the axis (a measure read as days) are drawn in proportion instead: the longest bar
        // is a bit shorter than the gap between starts, so each bar stays its own mark instead of merging into one band.
        const distinct = [...new Set(starts)].sort((x, y) => x - y);
        const gaps = distinct.slice(1).map((time, index) => time - distinct[index]!);
        const step = gaps.length ? gaps.sort((x, y) => x - y)[Math.floor(gaps.length / 2)]! : tail;
        let longest = 0;
        for (const value of values) {
          const end = value[ganttEnd] === null ? NaN : Date.parse(String(value[ganttEnd]));
          const begin = Date.parse(String(value[start.key]));
          if (Number.isFinite(end) && Number.isFinite(begin)) longest = Math.max(longest, end - begin);
        }
        const overflow = distinct.length > 0 && distinct[distinct.length - 1]! + longest > upper;
        for (const value of values) {
          const begin = Date.parse(String(value[start.key]));
          const end = value[ganttEnd] === null ? NaN : Date.parse(String(value[ganttEnd]));
          if (!Number.isFinite(end) || !Number.isFinite(begin)) continue;
          if (overflow && longest > 0) value[ganttEnd] = new Date(begin + Math.max(((end - begin) / longest) * step * 0.9, step * 0.12)).toISOString();
        }
        const lastEnd = Math.max(upper, ...values.map((value) => (value[ganttEnd as string] === null ? 0 : Date.parse(String(value[ganttEnd as string])) || 0)));
        ganttDomain = [new Date(first).toISOString(), new Date(lastEnd).toISOString()];
      }
    }
  }

  const responsive = opts.width === undefined && opts.height === undefined;
  const fit = sheet.fit ?? 'entire';
  // A faceted (nested header) chart is sized per pane: the whole figure must
  // fill the canvas, so each pane gets its share of the width and height and
  // the fonts keep their size (Vega-Lite does not size facets by 'container').
  const distinctCount = (columns: QueryColumn[]): number => {
    if (!columns.length) return 1;
    const indexes = columns.map((column) => result.columns.indexOf(column));
    if (indexes.some((index) => index < 0)) return 1;
    return Math.max(
      1,
      new Set(
        result.rows.map((row) =>
          indexes.map((index) => String(row[index])).join('\u001f'),
        ),
      ).size,
    );
  };
  const paneColumns = distinctCount(facetColumns);
  // Folded measures stack one pane row per measure (see foldMeasures below).
  const measureRowCount = innerRows.filter(continuousMeasure).length;
  const foldPanes =
    facetColumns.length > 0 &&
    facetRows.length === 0 &&
    measureRowCount >= 2 &&
    !sheet.dualAxis &&
    !sheet.combinedAxis &&
    type !== 'pie' &&
    type !== 'gantt' &&
    type !== 'text'
      ? measureRowCount
      : 1;
  const paneRows = distinctCount(facetRows) * foldPanes;
  const facetPane = (total: number, panes: number, chrome: number): number =>
    Math.max(40, Math.floor((total - chrome) / panes));
  const hasFacets = facetColumns.length > 0 || facetRows.length > 0;
  const width = responsive
    ? 'container'
    : hasFacets
      ? facetPane(opts.width ?? 640, paneColumns, facetColumns.length ? 110 : 90)
      : opts.width ?? 640;
  const height = responsive
    ? 'container'
    : hasFacets
      ? facetPane(opts.height ?? 360, paneRows, facetRows.length ? 90 : 90 + 24 * facetColumns.length)
      : opts.height ?? 360;
  const selection = {
    name: 'sel',
    select: { type: 'point', on: 'mouseover' },
  };
  const rowMeasures = innerRows.filter(continuousMeasure);
  const columnMeasures = innerColumns.filter(continuousMeasure);
  const dualRows = sheet.dualAxis && rowMeasures.length >= 2;
  const dualColumns =
    !dualRows && sheet.dualAxis && columnMeasures.length >= 2;
  const combinedRows =
    sheet.combinedAxis === true &&
    !sheet.dualAxis &&
    rowMeasures.length >= 2;
  const combinedColumns =
    !combinedRows &&
    sheet.combinedAxis === true &&
    !sheet.dualAxis &&
    columnMeasures.length >= 2;
  const multiMeasurePanes =
    !sheet.dualAxis &&
    !sheet.combinedAxis &&
    type !== 'pie' &&
    type !== 'gantt' &&
    type !== 'text' &&
    !facetRows.length &&
    !facetColumns.length;
  let chart: Spec;
  // Two or more measures on Rows next to Columns facets (Category, YEAR(Order Date)):
  // fold them into long form and facet a row per measure, so the panes stack like Tableau's.
  const foldMeasures =
    !multiMeasurePanes &&
    !sheet.dualAxis &&
    !sheet.combinedAxis &&
    type !== 'pie' &&
    type !== 'gantt' &&
    type !== 'text' &&
    rowMeasures.length >= 2 &&
    facetColumns.length > 0 &&
    facetRows.length === 0
      ? { keys: rowMeasures.map((m) => m.key), names: Object.fromEntries(rowMeasures.map((m) => [m.key, m.name])) }
      : null;

  if (combinedRows || combinedColumns) {
    const measures = combinedRows ? rowMeasures : columnMeasures;
    const fixed = shelfAxis(combinedRows ? innerColumns : innerRows);
    const measureChannel = combinedRows ? 'y' : 'x';

    const layers = measures.map((measure, index) => {
      const encoding: Spec = { ...common };
      if (combinedRows) {
        if (fixed) encoding.x = axisDef(fixed, sheet, result);
        encoding.y = combinedMeasureDef(measure, sheet, result);
      } else {
        encoding.x = combinedMeasureDef(measure, sheet, result);
        if (fixed) encoding.y = axisDef(fixed, sheet, result);
      }

      if (!color) {
        encoding.color = {
          datum: measure.name,
          type: 'nominal',
          title: 'Measures',
        };
        if (opts.legend === false) encoding.color.legend = null;
      }

      applyStack(encoding, type, color, details, facetDimensions);
      const layer: Spec = { mark: markDef(type), encoding };
      if (opts.selection && index === 0) layer.params = [selection];
      return layer;
    });

    chart = {
      width,
      height,
      layer: layers,
      resolve: {
        scale: { [measureChannel]: 'shared' },
      },
    };
  } else if (multiMeasurePanes && columnMeasures.length >= 2) {
    const shared = shelfAxis(innerRows);
    const sharedAxis = shared ? axisDef(shared, sheet, result) : null;
    const sharedDiscrete =
      sharedAxis?.type === 'ordinal' || sharedAxis?.type === 'nominal';

    const units = columnMeasures.map((measure, index) => {
      const encoding: Spec = {
        ...common,
        x: pageScale(axisDef(measure, sheet, result), measure.key, sheet, type),
      };
      if (shared) encoding.y = axisDef(shared, sheet, result);

      // Repeated row headers between horizontal panes add noise. Keep the
      // shared axis on the first pane and suppress it on all subsequent panes.
      if (index > 0 && encoding.y) {
        encoding.y = {
          ...encoding.y,
          axis: { labels: false, ticks: false, title: null },
        };
      }

      applyStack(encoding, type, color, details, facetDimensions);
      const unit: Spec = {
        // Concatenated children cannot use container sizing.
        width: 320,
        height: sharedDiscrete ? { step: 28 } : 300,
        mark: markDef(type),
        encoding,
      };
      if (opts.selection && index === 0) unit.params = [selection];
      return unit;
    });

    chart = {
      hconcat: units,
      resolve: { scale: { x: 'independent' } },
    };
  } else if (multiMeasurePanes && rowMeasures.length >= 2) {
    const shared = shelfAxis(innerColumns);
    const sharedAxis = shared ? axisDef(shared, sheet, result) : null;
    const sharedDiscrete =
      sharedAxis?.type === 'ordinal' || sharedAxis?.type === 'nominal';

    const units = rowMeasures.map((measure, index) => {
      const encoding: Spec = {
        ...common,
        y: pageScale(axisDef(measure, sheet, result), measure.key, sheet, type),
      };
      if (shared) encoding.x = axisDef(shared, sheet, result);

      if (index > 0 && encoding.x) {
        encoding.x = {
          ...encoding.x,
          axis: { labels: false, ticks: false, title: null },
        };
      }

      applyStack(encoding, type, color, details, facetDimensions);
      const unit: Spec = {
        width: sharedDiscrete ? { step: 60 } : 400,
        height: 200,
        mark: markDef(type),
        encoding,
      };
      if (opts.selection && index === 0) unit.params = [selection];
      return unit;
    });

    chart = {
      vconcat: units,
      resolve: { scale: { y: 'independent' } },
    };
  } else if (dualRows || dualColumns) {
    const measures = (dualRows ? rowMeasures : columnMeasures).slice(-2);
    const fixed = shelfAxis(dualRows ? innerColumns : innerRows);
    const layers = measures.map((measure, index) => {
      const encoding: Spec = { ...common };
      if (dualRows) {
        if (fixed) encoding.x = axisDef(fixed, sheet, result);
        encoding.y = axisDef(measure, sheet, result);
      } else {
        encoding.x = axisDef(measure, sheet, result);
        if (fixed) encoding.y = axisDef(fixed, sheet, result);
      }
      applyStack(encoding, type, color, details, facetDimensions);
      const layer: Spec = { mark: markDef(type), encoding };
      if (opts.selection && index === 0) layer.params = [selection];
      return layer;
    });

    chart = {
      width,
      height,
      layer: layers,
      resolve: {
        scale: { [dualRows ? 'y' : 'x']: 'independent' },
      },
    };
  } else {
    const encoding: Spec = { ...common };
    if (type === 'gantt') {
      const column = shelfAxis(innerColumns);
      const row = shelfAxis(innerRows);
      if (column) encoding.x = axisDef(column, sheet, result);
      if (row) encoding.y = axisDef(row, sheet, result);
      if (ganttEnd) {
        const channel = ganttChannel;
        const startDef = encoding[channel];
        if (startDef && ganttDomain) {
          encoding[channel] = { ...startDef, scale: { ...(startDef.scale ?? {}), domain: ganttDomain, nice: false } };
        }
        encoding[`${channel}2`] = { field: ganttEnd, title: size?.name ?? 'End' };
      }
    } else if (type !== 'pie') {
      const column = shelfAxis(innerColumns);
      const row = shelfAxis(innerRows);
      if (column) encoding.x = axisDef(column, sheet, result);
      if (row) encoding.y = axisDef(row, sheet, result);
      if (foldMeasures && encoding.y) {
        encoding.y = { ...encoding.y, field: '__value', title: null, axis: { ...(encoding.y.axis ?? {}), title: null } };
      }
    }
    if (grandTotal) {
      // 'Grand Total' stays last whatever the sort: the axis domain is the sorted members, then the total.
      for (const channel of ['x', 'y'] as const) {
        const def = encoding[channel];
        if (!def || typeof def !== 'object' || def.field !== grandTotal.dimKey) continue;
        const members: unknown[] = Array.isArray(def.scale?.domain)
          ? [...def.scale.domain]
          : Array.isArray(def.sort)
            ? [...def.sort]
            : [...new Set(values.filter((v) => v !== undefined && v[grandTotal.dimKey] !== GRAND_TOTAL).map((v) => v[grandTotal.dimKey]))].sort((a, b) =>
                def.sort === 'descending' ? String(b).localeCompare(String(a), undefined, { numeric: true }) : String(a).localeCompare(String(b), undefined, { numeric: true }),
              );
        const domain = [...members.filter((m) => m !== GRAND_TOTAL), GRAND_TOTAL];
        encoding[channel] = { ...def, scale: { ...(def.scale ?? {}), domain }, sort: null };
      }
    }
    applyStack(encoding, type, color, details, facetDimensions);
    // Box-and-whisker: quartiles, whiskers at 1.5 IQR and outliers per member, over the underlying records.
    const mark = sheet.marks.layout === 'boxplot' ? {
          type: 'boxplot',
          extent: 1.5,
          size: 40,
          box: { fill: '#d6e2f0', stroke: '#4e79a7' },
          median: { color: '#222222', thickness: 2 },
          rule: { color: '#4e79a7' },
          outliers: { color: '#4e79a7', size: 14, opacity: 0.7 },
        } : type === 'gantt' ? (() => { const base = markDef(type) as Spec | string; return { ...(typeof base === 'string' ? { type: base } : base), clip: true }; })() : markDef(type);
    chart = { width, height, mark, encoding };
    if (opts.selection && sheet.marks.layout !== 'boxplot') chart.params = [selection];
    // Pages with several measures: every measure keeps the axis range it has over all pages. Two invisible
    // points per pane (the measure's min and max over all pages) stretch each pane's own scale to it.
    const extents = foldMeasures && values.length ? foldMeasures.keys.filter((key) => sheet.pageExtents?.[key]) : [];
    if (extents.length > 0 && sheet.pageExtents) {
      const base = values[0]!;
      for (const index of [0, 1] as const) {
        const row: Spec = { ...base, __ext: true };
        for (const key of extents) row[key] = sheet.pageExtents[key]![index];
        values.push(row);
      }
      const { params, ...unit } = chart;
      const main: Spec = { ...unit, transform: [{ filter: '!datum.__ext' }] };
      if (params) main.params = params;
      delete main.width;
      delete main.height;
      chart = {
        width: chart.width,
        height: chart.height,
        layer: [
          main,
          {
            transform: [{ filter: 'datum.__ext' }],
            // Never a real mark: not clickable, no tooltip, nothing to select near a page's min or max.
            mark: { type: 'point', opacity: 0, size: 1, interactive: false, tooltip: null },
            encoding: { x: encoding.x, y: encoding.y, tooltip: null },
          },
        ],
      };
    }
  }

  const concatKey = chart.hconcat
    ? 'hconcat'
    : chart.vconcat
      ? 'vconcat'
      : null;

  if (labels.length && type !== 'text') {
    const text = labelFieldDef(labels[0], sheet);
    if (concatKey) {
      chart[concatKey] = chart[concatKey].map((pane: Spec) => {
        const unit: Spec = { mark: pane.mark, encoding: pane.encoding };
        if (pane.params) unit.params = pane.params;
        const base = pane.encoding ?? {};
        return {
          width: pane.width,
          height: pane.height,
          layer: [unit, labelLayer(type, base, text)],
        };
      });
    } else if (chart.layer) {
      const base = chart.layer[0]?.encoding ?? {};
      chart.layer.push(labelLayer(type, base, text));
    } else {
      const unit: Spec = { mark: chart.mark, encoding: chart.encoding };
      if (chart.params) unit.params = chart.params;
      const base = chart.encoding ?? {};
      chart = {
        width: chart.width,
        height: chart.height,
        layer: [unit, labelLayer(type, base, text)],
      };
    }
  }

  if (responsive && fit !== 'entire' && !concatKey) {
    const sizingEncoding: Spec =
      chart.encoding ?? chart.layer?.[0]?.encoding ?? {};
    const discreteAxis = (channel: 'x' | 'y') =>
      sizingEncoding[channel]?.type === 'ordinal' ||
      sizingEncoding[channel]?.type === 'nominal';
    const standardWidth = discreteAxis('x') ? { step: 60 } : 600;
    const standardHeight = discreteAxis('y') ? { step: 28 } : 400;

    if (fit === 'standard' || fit === 'height') {
      chart.width = standardWidth;
    }
    if (fit === 'standard' || fit === 'width') {
      chart.height = standardHeight;
    }
  }

  const spec: Spec = {
    $schema: 'https://vega.github.io/schema/vega-lite/v5.json',
    data: { values },
  };
  if (concatKey) {
    spec.autosize = { type: 'pad' };
  } else if (responsive) {
    spec.autosize =
      fit === 'entire'
        ? { type: 'fit', contains: 'padding' }
        : { type: 'pad' };
  }

  if (facetRows.length || facetColumns.length) {
    // Nest one facet level per outer dimension. Building from the inside out
    // retains shelf order, so row headers read Region > Category and column
    // headers follow the equivalent Columns-shelf order.
    const levels = Math.max(facetRows.length, facetColumns.length);
    let faceted: Spec = chart;
    for (let level = levels - 1; level >= 0; level -= 1) {
      const facet: Spec = {};
      if (facetRows[level]) {
        facet.row = facetDef(facetRows[level], sheet, result);
      }
      if (facetColumns[level]) {
        facet.column = facetDef(facetColumns[level], sheet, result);
      }
      if (foldMeasures && level === 0) {
        facet.row = {
          field: '__measure',
          type: 'nominal',
          sort: foldMeasures.keys,
          header: { title: null, labelAngle: 0, labelAlign: 'left', labelExpr: `${JSON.stringify(foldMeasures.names)}[datum.value]` },
        };
      }
      faceted = { facet, spec: faceted };
    }
    if (foldMeasures) {
      spec.transform = [{ fold: foldMeasures.keys, as: ['__measure', '__value'] }];
      faceted.resolve = { scale: { y: 'independent' } };
    }
    // Each parent member has its own order of the inner dimension: one scale per pane.
    const perPane = (sheet.sort ?? []).some((entry) => engineOrdered(sheet, entry));
    if (perPane) {
      const channel = sheet.rows.some((pill) => pill.discrete && pill.agg === 'NONE' && (sheet.sort ?? []).some((entry) => entry.field === pill.field && engineOrdered(sheet, entry))) ? 'y' : 'x';
      faceted.resolve = { ...(faceted.resolve ?? {}), scale: { ...(faceted.resolve?.scale ?? {}), [channel]: 'independent' } };
    }
    Object.assign(spec, faceted);
  } else {
    Object.assign(spec, chart);
  }

  spec.config = {
    ...tableauVegaConfig(),
    ...(spec.config ?? {}),
  };
  const withAxes = applyAxisSettings(spec, sheet, result.axes);
  const recalculated = recalculatedReferenceLines(sheet, result, opts.highlight);
  const withReferenceLines = applyReferenceLines(
    withAxes,
    recalculated.lines.length
      ? [...(result.referenceLines ?? []), ...recalculated.lines]
      : result.referenceLines,
    recalculated.definitions.length
      ? { ...sheet, referenceLines: [...(sheet.referenceLines ?? []), ...recalculated.definitions] }
      : sheet,
  );
  const withPages = applyPageSeries(
    applyLookFixes(withReferenceLines, sheet, result),
    sheet,
    result,
  );
  const withTrend = applyTrendAndForecast(withPages, sheet, result);
  const withMarksCards = applyMarksCards(withTrend, sheet);
  const withMarkOptions = applyLabelText(applyMarkOptions(withMarksCards, sheet), sheet, result.columns);
  const withTooltip = applyShowTooltips(
    applyDefaultTooltip(
      applyTooltipText(withMarkOptions, sheet, result.columns),
      sheet,
      result,
    ),
    sheet,
  );
  return applyHighlight(
    applyMeasureNamesOrder(applyPaneFormats(applyWorksheetFont(applyHiddenHeaders(applyHeaderLabels(withTooltip, sheet), sheet), sheet), sheet), sheet, result),
    result,
    opts.highlight,
    opts.highlightTuples,
  );
}

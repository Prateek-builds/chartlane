// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { tupleExpression } from './tuples';
import type { MarkTuple } from './tuples';
import { pillLabel } from '../types';
import { dateTooltipFormat } from './dateTooltip';
import type { FontSpec, Pill, QueryResult, SheetSpec } from '../types';

type Spec = Record<string, any>;
type Channel = 'x' | 'y';

function isSpec(value: unknown): value is Spec {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(value: Spec, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function markType(unit: Spec): string | undefined {
  if (typeof unit.mark === 'string') return unit.mark;
  if (isSpec(unit.mark) && typeof unit.mark.type === 'string') {
    return unit.mark.type;
  }
  return undefined;
}

/**
 * Visit standalone mark units and units nested in layers, facets, repeats,
 * and concatenations. Layer parents are supplied so bar units can find their
 * sibling label layers.
 */
function forEachUnit(
  spec: Spec,
  fn: (unit: Spec, layerParent: Spec | undefined) => void,
): void {
  const visited = new Set<Spec>();

  const visit = (node: unknown, layerParent: Spec | undefined): void => {
    if (!isSpec(node) || visited.has(node)) return;
    visited.add(node);

    if (hasOwn(node, 'mark')) {
      fn(node, layerParent);
      return;
    }

    if (Array.isArray(node.layer)) {
      for (const child of [...node.layer]) {
        visit(child, node);
      }
    }

    for (const key of ['spec', 'hconcat', 'vconcat', 'concat']) {
      const child = node[key];
      if (Array.isArray(child)) {
        for (const entry of [...child]) {
          visit(entry, undefined);
        }
      } else {
        visit(child, undefined);
      }
    }
  };

  visit(spec, undefined);
}

function inlineDataValues(spec: Spec): unknown[] {
  if (!isSpec(spec.data) || !Array.isArray(spec.data.values)) return [];
  return spec.data.values;
}

function maximumFieldValue(values: unknown[], field: string): number | undefined {
  let maximum: number | undefined;

  for (const row of values) {
    if (!isSpec(row)) continue;
    const value = row[field];
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    if (maximum === undefined || value > maximum) maximum = value;
  }

  return maximum;
}

function textSiblings(layerParent: Spec | undefined): Spec[] {
  if (!layerParent || !Array.isArray(layerParent.layer)) return [];
  return layerParent.layer.filter(
    (member): member is Spec => isSpec(member) && markType(member) === 'text',
  );
}

function hasExplicitDomain(channelEncoding: Spec): boolean {
  if (!isSpec(channelEncoding.scale)) return false;
  return (
    hasOwn(channelEncoding.scale, 'domain') ||
    hasOwn(channelEncoding.scale, 'domainMax')
  );
}

/**
 * Give outside-end bar labels room beyond the largest value. The label layer
 * receives the same scale settings so layer scale resolution cannot clip the
 * labels at the original data maximum.
 */
function applyLabelHeadroom(
  unit: Spec,
  layerParent: Spec | undefined,
  values: unknown[],
): void {
  if (markType(unit) !== 'bar' || !isSpec(unit.encoding)) return;

  const labels = textSiblings(layerParent);
  if (!labels.length) return;

  for (const channel of ['x', 'y'] as Channel[]) {
    const channelEncoding = unit.encoding[channel];
    if (
      !isSpec(channelEncoding) ||
      channelEncoding.type !== 'quantitative' ||
      typeof channelEncoding.field !== 'string' ||
      channelEncoding.field.length === 0 ||
      channelEncoding.stack === 'zero' ||
      channelEncoding.stack === true ||
      hasExplicitDomain(channelEncoding)
    ) {
      continue;
    }

    const field = channelEncoding.field;
    const maximum = maximumFieldValue(values, field);
    if (maximum === undefined || maximum <= 0) continue;

    const domainMax = maximum * 1.15;
    const scale = isSpec(channelEncoding.scale) ? channelEncoding.scale : {};
    channelEncoding.scale = {
      ...scale,
      zero: true,
      nice: true,
      domainMax,
    };

    for (const label of labels) {
      if (!isSpec(label.encoding)) continue;
      const labelChannel = label.encoding[channel];
      if (!isSpec(labelChannel) || labelChannel.field !== field) continue;

      const labelScale = isSpec(labelChannel.scale) ? labelChannel.scale : {};
      labelChannel.scale = {
        ...labelScale,
        zero: true,
        nice: true,
        domainMax,
      };
    }
  }
}

interface ColorLegendContext {
  sharedDiscreteDimension: boolean;
  columns: QueryResult['columns'];
  rows: QueryResult['rows'];
}

function isDiscreteNonMeasurePill(pill: Pill | null | undefined): boolean {
  return pill?.discrete === true && pill.agg === 'NONE';
}

function sameFieldCaseInsensitive(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function colorLegendContext(
  sheet: SheetSpec,
  result: QueryResult,
): ColorLegendContext | null {
  const colorPill = sheet?.marks?.color;
  if (!colorPill) return null;

  const columns = result?.columns ?? [];
  const rows = result?.rows ?? [];
  const axisPills = [
    ...(sheet?.rows ?? []),
    ...(sheet?.columns ?? []),
  ];

  // The engine can reuse an axis query column for Colour instead of emitting
  // a separate colour-shelf column. Compare the pills on the sheet so this
  // redundant legend can still be identified from the reused column.
  const sheetSharesDiscreteDimension =
    isDiscreteNonMeasurePill(colorPill) &&
    axisPills.some(
      (pill) =>
        isDiscreteNonMeasurePill(pill) &&
        sameFieldCaseInsensitive(pill.field, colorPill.field),
    );

  // Retain the query-column comparison for results that do contain a separate
  // colour column, whose key can differ from the corresponding axis key.
  const colorColumn = columns.find((column) => column.shelf === 'color');
  let resultSharesDiscreteDimension = false;
  if (colorColumn) {
    resultSharesDiscreteDimension = columns.some((column) => {
      if (column.shelf !== 'rows' && column.shelf !== 'columns') return false;
      return (
        column.role === 'dimension' &&
        column.discrete === true &&
        column.field === colorColumn.field
      );
    });
  }

  return {
    sharedDiscreteDimension:
      sheetSharesDiscreteDimension || resultSharesDiscreteDimension,
    columns,
    rows,
  };
}

function hasAtMostOneDistinctValue(
  context: ColorLegendContext,
  field: string,
): boolean {
  const columnIndex = context.columns.findIndex(
    (column) => column.key === field,
  );
  if (columnIndex < 0) return false;

  const distinctValues = new Set<unknown>();
  for (const row of context.rows) {
    if (!Array.isArray(row)) continue;
    distinctValues.add(row[columnIndex]);
    if (distinctValues.size > 1) return false;
  }

  return true;
}

function applyColorLegendFix(
  unit: Spec,
  context: ColorLegendContext | null,
): void {
  if (!context || !isSpec(unit.encoding)) return;

  const colorEncoding = unit.encoding.color;
  if (!isSpec(colorEncoding) || typeof colorEncoding.field !== 'string') {
    return;
  }

  if (
    context.sharedDiscreteDimension ||
    hasAtMostOneDistinctValue(context, colorEncoding.field)
  ) {
    colorEncoding.legend = null;
  }
}

/**
 * Text layers can inherit a field colour from their sibling mark. Unless the
 * label options explicitly preserve or override that colour, use a neutral
 * dark grey so labels do not unnecessarily use the categorical palette.
 */
function applyTextLabelColorFix(unit: Spec, sheet: SheetSpec): void {
  if (markType(unit) !== 'text' || !isSpec(unit.encoding)) return;

  const colorEncoding = unit.encoding.color;
  if (!isSpec(colorEncoding) || hasOwn(colorEncoding, 'value')) return;
  if (typeof colorEncoding.field !== 'string') return;

  const labelOptions = sheet?.marks?.labelOptions;
  if (labelOptions?.matchColor === true) return;

  const fontColor = labelOptions?.font?.color;
  if (typeof fontColor === 'string' && fontColor.length > 0) return;

  unit.encoding.color = { value: '#333333' };
}

/**
 * Truncate long discrete y-axis labels instead of allowing them to overflow,
 * and keep every label rather than dropping labels that overlap. Axes whose
 * labels are explicitly hidden are left unchanged.
 */
function applyDiscreteYAxisLabelFix(unit: Spec): void {
  if (!isSpec(unit.encoding)) return;

  const yEncoding = unit.encoding.y;
  if (
    !isSpec(yEncoding) ||
    (yEncoding.type !== 'nominal' && yEncoding.type !== 'ordinal')
  ) {
    return;
  }

  if (isSpec(yEncoding.axis) && yEncoding.axis.labels === false) return;

  const axis = isSpec(yEncoding.axis) ? yEncoding.axis : {};
  yEncoding.axis = {
    ...axis,
    labelLimit: hasOwn(axis, 'labelLimit') ? axis.labelLimit : 180,
    labelOverlap: false,
  };
}

export function applyLookFixes(
  spec: Spec,
  sheet: SheetSpec,
  result: QueryResult,
): Spec {
  const output = structuredClone(spec) as Spec;
  const values = inlineDataValues(output);
  const legendContext = colorLegendContext(sheet, result);

  forEachUnit(output, (unit, layerParent) => {
    applyLabelHeadroom(unit, layerParent, values);
    applyColorLegendFix(unit, legendContext);
    applyTextLabelColorFix(unit, sheet);
    applyDiscreteYAxisLabelFix(unit);
  });

  return output;
}

function tooltipFormatFor(
  column: QueryResult['columns'][number],
  sheet: SheetSpec,
): string | undefined {
  if (column.role !== 'measure') return undefined;
  const user = sheet.format?.[column.field] ?? sheet.format?.[column.name];
  const spec = user ?? column.format;
  if (spec?.number === 'percent') return `.${spec.decimals ?? 1}%`;
  if (spec?.number === 'currency') return `$,.${spec.decimals ?? 0}f`;
  if (spec?.number === 'number') return `,.${spec.decimals ?? 0}f`;
  return ',.2~f';
}

/**
 * Tableau's default tooltip: when no tooltip pill and no tooltip text is set,
 * hovering a mark lists every dimension and measure of the view with its
 * value, e.g. `Category: Furniture`, `SUM(Sales): 741,999`.
 */
export function applyDefaultTooltip(
  spec: Spec,
  sheet: SheetSpec,
  result: QueryResult,
): Spec {
  const marks = sheet.marks;
  if (marks.tooltip.length > 0 || (marks.tooltipText ?? '') !== '') return spec;

  const excluded = sheet.tooltipExclude ?? [];
  const columns = result.columns.filter(
    (column) =>
      !excluded.includes(column.name) &&
      column.shelf !== 'pages' &&
      column.shelf !== 'tooltip' &&
      column.key !== '__page' &&
      !column.key.endsWith('__end'),
  );
  if (columns.length === 0) return spec;

  const seen = new Set<string>();
  const fields: Spec[] = [];
  for (const column of columns) {
    // The same column can appear on several shelves (rows and colour).
    const signature = `${column.field}\u001f${column.name}`;
    if (seen.has(signature)) continue;
    seen.add(signature);
    const entry: Spec = {
      field: column.key,
      title: column.name,
      type: column.role === 'measure' ? 'quantitative' : 'nominal',
    };
    // An exact (continuous) date reads "January 2022", not epoch milliseconds.
    const dateFormat = dateTooltipFormat(column, sheet);
    if (dateFormat) {
      entry.type = 'temporal';
      entry.format = dateFormat;
      fields.push(entry);
      continue;
    }
    const format = tooltipFormatFor(column, sheet);
    if (format) entry.format = format;
    fields.push(entry);
  }

  const output = structuredClone(spec) as Spec;
  forEachUnit(output, (unit, layerParent) => {
    // Layers with their own data (reference lines, trends) have no tooltip.
    if (layerParent && hasOwn(unit, 'data')) return;
    const encoding = isSpec(unit.encoding) ? unit.encoding : (unit.encoding = {});
    if (!hasOwn(encoding, 'tooltip')) encoding.tooltip = fields;
    // A line or area only has the one path to hover: add invisible points so each datum shows its tooltip.
    const mark = unit.mark;
    const type = typeof mark === 'string' ? mark : isSpec(mark) ? mark.type : undefined;
    if (type === 'line' || type === 'area') {
      const withPoint: Spec = typeof mark === 'string' ? { type } : { ...(mark as Spec) };
      if (!hasOwn(withPoint, 'point')) withPoint.point = { opacity: 0, size: 120 };
      unit.mark = withPoint;
    }
  });
  return output;
}

/**
 * Click selection: marks whose dimension value is not selected fade to 35%.
 * The dimension is the result column whose values contain every selected one.
 */
export function applyHighlight(
  spec: Spec,
  result: QueryResult,
  values: string[] | undefined,
  tuples?: MarkTuple[],
): Spec {
  let test: string | null = null;
  if (tuples && tuples.length > 0) {
    // Several dimensions: a mark stays lit only when it matches every value of one tuple.
    test = tupleExpression(tuples, (field) =>
      result.columns.find((column) => column.role === 'dimension' && column.field === field)?.key ?? null,
    );
  }
  if (!test) {
    if (!values || values.length === 0) return spec;
    const wanted = new Set(values);
    const column = result.columns.find((candidate, index) => {
      if (candidate.role !== 'dimension') return false;
      const present = new Set(result.rows.map((row) => String(row[index])));
      return [...wanted].every((value) => present.has(value));
    });
    if (!column) return spec;
    test = `indexof(${JSON.stringify(values)}, toString(datum[${JSON.stringify(column.key)}])) >= 0`;
  }
  const output = structuredClone(spec) as Spec;
  forEachUnit(output, (unit, layerParent) => {
    if (layerParent && hasOwn(unit, 'data')) return;
    const type = markType(unit);
    if (type === 'text' || type === 'rule' || type === 'rect' && !isSpec(unit.encoding)) return;
    const encoding = isSpec(unit.encoding) ? unit.encoding : (unit.encoding = {});
    if (hasOwn(encoding, 'opacity')) return;
    encoding.opacity = { condition: { test, value: 1 }, value: 0.35 };
  });
  return output;
}

/**
 * Rotate Label (right-click a header) and Format > Worksheet > Hide row / column labels:
 * rotated header text, and the field-name label bars of Rows / Columns hidden.
 */
export function applyHeaderLabels(spec: Spec, sheet: SheetSpec): Spec {
  const rotated = sheet.rotateLabels ?? [];
  const worksheet = (sheet.formatPanes?.worksheet ?? {}) as { hideRowLabels?: boolean; hideColumnLabels?: boolean };
  if (rotated.length === 0 && !worksheet.hideRowLabels && !worksheet.hideColumnLabels) return spec;
  const output = structuredClone(spec) as Spec;
  const discrete = (def: Spec) => def.type === 'nominal' || def.type === 'ordinal';

  forEachUnit(output, (unit) => {
    const encoding = isSpec(unit.encoding) ? unit.encoding : undefined;
    if (!encoding) return;
    for (const channel of ['x', 'y'] as const) {
      const def = encoding[channel];
      if (!isSpec(def)) continue;
      const title = typeof def.title === 'string' ? def.title : undefined;
      if (title && rotated.includes(title)) def.axis = { ...(isSpec(def.axis) ? def.axis : {}), labelAngle: -90 };
      const hide = channel === 'y' ? worksheet.hideRowLabels : worksheet.hideColumnLabels;
      if (hide && discrete(def)) {
        def.axis = { ...(isSpec(def.axis) ? def.axis : {}), title: null };
        def.title = null;
      }
    }
  });

  const facets = (node: unknown): void => {
    if (!isSpec(node)) return;
    if (isSpec(node.facet)) {
      for (const channel of ['row', 'column'] as const) {
        const def = node.facet[channel];
        if (!isSpec(def)) continue;
        const title = typeof def.title === 'string' ? def.title : undefined;
        const header: Spec = isSpec(def.header) ? { ...def.header } : {};
        if (title && rotated.includes(title)) header.labelAngle = -90;
        if (channel === 'row' ? worksheet.hideRowLabels : worksheet.hideColumnLabels) header.title = null;
        def.header = header;
      }
    }
    if (isSpec(node.spec)) facets(node.spec);
  };
  facets(output);
  return output;
}

/**
 * Show Header off for a pill: its axis labels, ticks and title (or the facet
 * header) are hidden but the pill stays on the shelf.
 */
export function applyHiddenHeaders(spec: Spec, sheet: SheetSpec): Spec {
  const hidden = sheet.hideHeaders ?? [];
  if (hidden.length === 0) return spec;
  const output = structuredClone(spec) as Spec;

  forEachUnit(output, (unit) => {
    const encoding = isSpec(unit.encoding) ? unit.encoding : undefined;
    if (!encoding) return;
    for (const channel of ['x', 'y'] as const) {
      const def = encoding[channel];
      if (isSpec(def) && typeof def.title === 'string' && hidden.includes(def.title)) {
        def.axis = { ...(isSpec(def.axis) ? def.axis : {}), labels: false, ticks: false, title: null };
        def.title = null;
      }
    }
  });

  const hideFacet = (node: unknown): void => {
    if (!isSpec(node)) return;
    if (isSpec(node.facet)) {
      for (const channel of ['row', 'column'] as const) {
        const def = node.facet[channel];
        if (isSpec(def) && typeof def.title === 'string' && hidden.includes(def.title)) {
          def.header = { ...(isSpec(def.header) ? def.header : {}), labels: false, title: null };
        }
      }
    }
    if (isSpec(node.spec)) hideFacet(node.spec);
  };
  hideFacet(output);
  return output;
}

/**
 * Format > Worksheet > Font is the default for every text in the sheet: axis
 * labels and titles, headers, legends, mark labels. It goes in as Vega-Lite
 * config, so anything set explicitly (Rows / Columns / Grid sections, label
 * options) still overrides it.
 */
export function applyWorksheetFont(spec: Spec, sheet: SheetSpec): Spec {
  const pane = sheet.formatPanes?.worksheet as { font?: FontSpec } | undefined;
  const font = pane?.font;
  if (!font) return spec;
  const out = structuredClone(spec) as Spec;
  const weight = font.bold === undefined ? undefined : font.bold ? 'bold' : 'normal';
  const style = font.italic === undefined ? undefined : font.italic ? 'italic' : 'normal';

  const part = (prefixes: string[]): Spec => {
    const o: Spec = {};
    for (const p of prefixes) {
      if (font.family) o[`${p}Font`] = font.family;
      if (font.size !== undefined) o[`${p}FontSize`] = font.size;
      if (font.color) o[`${p}Color`] = font.color;
      if (weight) o[`${p}FontWeight`] = weight;
      if (style) o[`${p}FontStyle`] = style;
    }
    return o;
  };

  const config: Spec = isSpec(out.config) ? out.config : {};
  const merge = (key: string, value: Spec) => {
    config[key] = { ...(isSpec(config[key]) ? (config[key] as Spec) : {}), ...value };
  };
  merge('axis', part(['label', 'title']));
  // The theme sets the band (dimension header) label colour on axisBand, which outranks config.axis: set it there too.
  merge('axisBand', part(['label', 'title']));
  merge('header', part(['label', 'title']));
  merge('legend', part(['label', 'title']));
  const mark: Spec = {};
  if (font.family) mark.font = font.family;
  if (font.size !== undefined) mark.fontSize = font.size;
  if (font.color) mark.color = font.color;
  if (weight) mark.fontWeight = weight;
  if (style) mark.fontStyle = style;
  merge('text', mark);
  out.config = config;
  return out;
}


type LineFormat = { show?: boolean; color?: string; width?: number };

/** Walk every unit (spec with a mark) of a layered / concatenated / faceted spec. */
function eachUnitSpec(spec: Spec, fn: (unit: Spec) => void): void {
  if (!isSpec(spec)) return;
  if (spec.mark !== undefined) fn(spec);
  for (const key of ['layer', 'hconcat', 'vconcat', 'concat']) {
    const children = spec[key];
    if (Array.isArray(children)) for (const child of children) eachUnitSpec(child as Spec, fn);
  }
  if (isSpec(spec.spec)) eachUnitSpec(spec.spec as Spec, fn);
}

const fontAxisProps = (font: FontSpec | undefined, prefix: 'label' | 'title'): Spec => {
  const o: Spec = {};
  if (!font) return o;
  if (font.family) o[`${prefix}Font`] = font.family;
  if (font.size !== undefined) o[`${prefix}FontSize`] = font.size;
  if (font.color) o[`${prefix}Color`] = font.color;
  if (font.bold !== undefined) o[`${prefix}FontWeight`] = font.bold ? 'bold' : 'normal';
  if (font.italic !== undefined) o[`${prefix}FontStyle`] = font.italic ? 'italic' : 'normal';
  return o;
};

/**
 * Format > Rows / Columns fonts (headers = the axis labels, axis title font) and Format > Lines (grid, zero lines,
 * axis rulers, ticks). Written onto each axis so it outranks the theme's per-orientation defaults.
 */
export function applyPaneFormats(spec: Spec, sheet: SheetSpec): Spec {
  const panes = (sheet.formatPanes ?? {}) as Record<string, unknown>;
  const rows = panes.rows as { font?: FontSpec; titleFont?: FontSpec } | undefined;
  const columns = panes.columns as { font?: FontSpec; titleFont?: FontSpec } | undefined;
  const lines = panes.lines as { grid?: LineFormat; zero?: LineFormat; ruler?: LineFormat; ticks?: LineFormat } | undefined;
  const hasFonts = Boolean(rows?.font || rows?.titleFont || columns?.font || columns?.titleFont);
  const hasLines = Boolean(lines && Object.keys(lines).length);
  if (!hasFonts && !hasLines) return spec;

  const out = structuredClone(spec) as Spec;
  const lineProps = (): Spec => {
    const axis: Spec = {};
    if (!lines) return axis;
    const { grid, zero, ruler, ticks } = lines;
    if (grid || zero) {
      const gridShown = grid?.show ?? true;
      const zeroShown = zero?.show ?? true;
      axis.grid = gridShown || zeroShown;
      if (grid?.color) axis.gridColor = grid.color;
      if (grid?.width !== undefined) axis.gridWidth = grid.width;
      const at0 = 'datum.value === 0';
      if (zero?.color || zero?.width !== undefined) {
        if (zero.color) axis.gridColor = { condition: { test: at0, value: zero.color }, value: grid?.color ?? '#e6e6e6' };
        if (zero.width !== undefined) axis.gridWidth = { condition: { test: at0, value: zero.width }, value: grid?.width ?? 1 };
      }
      if (!gridShown || !zeroShown) {
        axis.gridOpacity = { condition: { test: at0, value: zeroShown ? 1 : 0 }, value: gridShown ? 1 : 0 };
      }
    }
    if (ruler) {
      axis.domain = ruler.show ?? false;
      if (ruler.color) axis.domainColor = ruler.color;
      if (ruler.width !== undefined) axis.domainWidth = ruler.width;
    }
    if (ticks) {
      axis.ticks = ticks.show ?? false;
      if (ticks.color) axis.tickColor = ticks.color;
      if (ticks.width !== undefined) axis.tickWidth = ticks.width;
    }
    return axis;
  };
  const common = lineProps();

  eachUnitSpec(out, (unit) => {
    const encoding = unit.encoding;
    if (!isSpec(encoding)) return;
    for (const channel of ['x', 'y'] as const) {
      const def = encoding[channel];
      if (!isSpec(def) || def.axis === null) continue;
      const pane = channel === 'x' ? columns : rows;
      const quantitative = def.type === 'quantitative' || def.type === 'temporal';
      const extra: Spec = {
        ...fontAxisProps(pane?.font, 'label'),
        ...fontAxisProps(pane?.titleFont, 'title'),
        ...common,
      };
      // Grid lines and zero lines belong to continuous axes; a band axis keeps its own no-grid look.
      if (!quantitative) delete extra.grid, delete extra.gridColor, delete extra.gridWidth, delete extra.gridOpacity;
      if (!Object.keys(extra).length) continue;
      def.axis = { ...(isSpec(def.axis) ? def.axis : {}), ...extra };
    }
  });
  return out;
}


/**
 * Measure Names / Measure Values follow the order of the Measure Values card, not the alphabet: every channel
 * that carries the Measure Names column gets the card order as its sort (marks, legend, headers).
 */
export function measureNamesOrder(sheet: SheetSpec, result: QueryResult): string[] {
  const nameColumn = result.columns.find((c) => c.field === ':Measure Names' || c.name === 'Measure Names');
  if (!nameColumn || !sheet.measureValues?.length) return [];
  const present = new Set(result.rows.map((row) => String(row[result.columns.indexOf(nameColumn)] ?? '')));
  const card = sheet.measureValues.map((pill) => pillLabel(pill)).filter((label) => present.has(label));
  return [...card, ...[...present].filter((name) => !card.includes(name))];
}

export function applyMeasureNamesOrder(spec: Spec, sheet: SheetSpec, result: QueryResult): Spec {
  const order = measureNamesOrder(sheet, result);
  const column = result.columns.find((c) => c.field === ':Measure Names' || c.name === 'Measure Names');
  if (!order.length || !column) return spec;
  const out = structuredClone(spec) as Spec;
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!isSpec(node)) return;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'encoding' && isSpec(value)) {
        for (const def of Object.values(value)) {
          if (isSpec(def) && def.field === column.key && def.sort === undefined) def.sort = order;
        }
      } else walk(value);
    }
  };
  walk(out);
  return out;
}

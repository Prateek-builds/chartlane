// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { MarksCard, QueryColumn, SheetSpec } from '../types';
import { dateTooltipFormat } from './dateTooltip';

export type Spec = Record<string, any>;

const hasOwn = (value: Spec, key: string) =>
  Object.prototype.hasOwnProperty.call(value, key);

const isObject = (value: unknown): value is Spec =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const finiteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function markType(mark: unknown): string | null {
  if (typeof mark === 'string') return mark;
  if (isObject(mark) && typeof mark.type === 'string') return mark.type;
  return null;
}

function ensureMark(unit: Spec): Spec | null {
  if (typeof unit.mark === 'string') {
    unit.mark = { type: unit.mark };
  }
  return isObject(unit.mark) ? unit.mark : null;
}

function childSpecs(node: Spec): Spec[] {
  const children: Spec[] = [];

  if (Array.isArray(node.layer)) {
    for (const layer of node.layer) {
      if (isObject(layer)) children.push(layer);
    }
  }

  if (isObject(node.spec)) children.push(node.spec);

  for (const key of ['concat', 'hconcat', 'vconcat']) {
    const value = node[key];
    if (Array.isArray(value)) {
      for (const child of value) {
        if (isObject(child)) children.push(child);
      }
    }
  }

  return children;
}

function forEachUnit(spec: Spec, fn: (unit: Spec) => void): void {
  if (!isObject(spec)) return;
  if (hasOwn(spec, 'mark')) fn(spec);
  for (const child of childSpecs(spec)) forEachUnit(child, fn);
}

function removeTextLayers(node: Spec): void {
  if (Array.isArray(node.layer)) {
    node.layer = node.layer.filter(
      (layer: unknown) =>
        !isObject(layer) || markType(layer.mark) !== 'text',
    );
  }

  for (const child of childSpecs(node)) removeTextLayers(child);
}

function quantitativeStackTarget(encoding: unknown): Spec | null {
  if (!isObject(encoding)) return null;

  // Prefer the vertical measure, matching the default stacking direction used
  // by the spec builder, and fall back to a horizontal measure.
  for (const channel of ['y', 'x']) {
    const definition = encoding[channel];
    if (!isObject(definition) || definition.type !== 'quantitative') {
      continue;
    }

    const hasField =
      definition.field !== undefined && definition.field !== null;
    const hasAggregate =
      definition.aggregate !== undefined && definition.aggregate !== null;
    if (hasField || hasAggregate) return definition;
  }

  return null;
}

function quantitativePositionField(encoding: unknown): string | null {
  if (!isObject(encoding)) return null;

  // Labels normally follow the vertical measure. Horizontal charts use x.
  for (const channel of ['y', 'x']) {
    const definition = encoding[channel];
    if (
      isObject(definition) &&
      definition.type === 'quantitative' &&
      typeof definition.field === 'string' &&
      definition.field.length > 0
    ) {
      return definition.field;
    }
  }

  return null;
}

function applyMinMaxLabels(unit: Spec): void {
  const field = quantitativePositionField(unit.encoding);
  if (!field) return;

  const transforms = Array.isArray(unit.transform) ? unit.transform : [];
  const datumField = `datum[${JSON.stringify(field)}]`;

  unit.transform = [
    ...transforms,
    {
      joinaggregate: [
        { op: 'max', field, as: '__max' },
        { op: 'min', field, as: '__min' },
      ],
      // Deliberately facet-free: do not inherit facet or dimension fields.
      groupby: [],
    },
    {
      filter: `${datumField} === datum.__max || ${datumField} === datum.__min`,
    },
  ];
}

function encodingField(encoding: unknown, channel: string): string | null {
  if (!isObject(encoding)) return null;

  const definition = encoding[channel];
  if (
    !isObject(definition) ||
    typeof definition.field !== 'string' ||
    definition.field.length === 0
  ) {
    return null;
  }

  return definition.field;
}

function applyEndsLabels(unit: Spec): void {
  const xField = encodingField(unit.encoding, 'x');
  if (!xField) return;

  const colorField = encodingField(unit.encoding, 'color');
  const groupby = colorField ? [colorField] : [];
  const transforms = Array.isArray(unit.transform) ? unit.transform : [];

  // Number points in x order within each colour series, then retain only the
  // final row number in each series.
  unit.transform = [
    ...transforms,
    {
      window: [{ op: 'row_number', as: '__rn' }],
      sort: [{ field: xField }],
      groupby,
    },
    {
      joinaggregate: [{ op: 'max', field: '__rn', as: '__rnmax' }],
      groupby,
    },
    {
      filter: 'datum.__rn === datum.__rnmax',
    },
  ];
}

function colorEncoding(node: Spec): any {
  return isObject(node.encoding) ? node.encoding.color : undefined;
}

function applyMatchColor(node: Spec, inheritedColor?: any): void {
  let availableColor = colorEncoding(node) ?? inheritedColor;

  // A label layer commonly omits the color channel even though its sibling
  // mark has one. Make that sibling color available to every label in the
  // same layer without leaking colors between concatenated charts.
  if (availableColor == null && Array.isArray(node.layer)) {
    for (const layer of node.layer) {
      if (!isObject(layer) || markType(layer.mark) === 'text') continue;
      const candidate = colorEncoding(layer);
      if (candidate != null) {
        availableColor = candidate;
        break;
      }
    }
  }

  if (
    hasOwn(node, 'mark') &&
    markType(node.mark) === 'text' &&
    availableColor != null
  ) {
    if (!isObject(node.encoding)) node.encoding = {};
    if (node.encoding.color == null) {
      node.encoding.color = availableColor;
    }
  }

  for (const child of childSpecs(node)) {
    applyMatchColor(child, availableColor);
  }
}

function tokenColumn(
  token: string,
  columns: QueryColumn[],
): QueryColumn | null {
  const name = token.trim();
  return (
    columns.find(
      (column) =>
        column &&
        typeof column.key === 'string' &&
        (column.name === name || column.field === name),
    ) ?? null
  );
}

function referencedColumns(
  text: string,
  columns: QueryColumn[],
): QueryColumn[] {
  const available = Array.isArray(columns) ? columns : [];
  const referenced: QueryColumn[] = [];
  const token = /<([^<>]+)>/g;
  let match: RegExpExecArray | null;

  while ((match = token.exec(text)) !== null) {
    const column = tokenColumn(match[1], available);
    if (
      column &&
      !referenced.some((existing) => existing.key === column.key)
    ) {
      referenced.push(column);
    }
  }

  return referenced;
}

function tooltipFieldType(column: QueryColumn): string {
  if (column.type === 'date' || column.type === 'datetime') {
    return column.discrete ? 'ordinal' : 'temporal';
  }
  if (column.role === 'measure' && !column.discrete) {
    return 'quantitative';
  }
  if (
    (column.type === 'integer' || column.type === 'real') &&
    (column.role === 'dimension' || column.discrete)
  ) {
    return 'ordinal';
  }
  return 'nominal';
}

export function tooltipExpression(
  text: string,
  columns: QueryColumn[],
  sheet?: SheetSpec,
): string {
  const available = Array.isArray(columns) ? columns : [];
  const parts: string[] = [];
  const token = /<([^<>]+)>/g;
  let cursor = 0;
  let literal = '';
  let match: RegExpExecArray | null;

  while ((match = token.exec(text)) !== null) {
    literal += text.slice(cursor, match.index);
    cursor = token.lastIndex;

    const column = tokenColumn(match[1], available);
    if (!column) {
      // Unknown tokens remain visible literally rather than silently dropping
      // part of a user's tooltip template.
      literal += match[0];
      continue;
    }

    if (literal) {
      parts.push(JSON.stringify(literal));
      literal = '';
    }
    // An exact date reads "January 2022", not epoch milliseconds.
    const dateFormat = sheet ? dateTooltipFormat(column, sheet) : null;
    parts.push(
      dateFormat
        ? `timeFormat(datum[${JSON.stringify(column.key)}], ${JSON.stringify(dateFormat)})`
        : `datum[${JSON.stringify(column.key)}]`,
    );
  }

  literal += text.slice(cursor);
  if (literal) parts.push(JSON.stringify(literal));

  return parts.length ? parts.join(' + ') : '""';
}

export function applyMarkOptions(spec: Spec, sheet: SheetSpec): Spec {
  const result = structuredClone(spec) as Spec;
  const marks = sheet?.marks;
  if (!isObject(result) || !marks) return result;

  const labelOptions = marks.labelOptions;
  if (labelOptions?.show === false) removeTextLayers(result);

  forEachUnit(result, (unit) => {
    const type = markType(unit.mark);
    if (!type) return;

    if (finiteNumber(marks.opacity)) {
      const mark = ensureMark(unit);
      if (mark) mark.opacity = marks.opacity;
    }

    if (marks.size == null && finiteNumber(marks.sizeValue)) {
      const value = Math.max(0, Math.min(1, marks.sizeValue));
      if (type === 'bar') {
        const mark = ensureMark(unit);
        if (mark) mark.size = Math.round(4 + value * 36);
      } else if (
        type === 'circle' ||
        type === 'square' ||
        type === 'rect' ||
        type === 'point'
      ) {
        const mark = ensureMark(unit);
        if (mark) mark.size = Math.round(20 + value * 480);
      } else if (type === 'line') {
        const mark = ensureMark(unit);
        if (mark) mark.strokeWidth = 1 + value * 5;
      } else if (type === 'arc') {
        const mark = ensureMark(unit);
        if (mark) mark.outerRadius = Math.round(40 + value * 160);
      }
    }

    const borderColor = marks.border?.color;
    if (
      type !== 'line' &&
      typeof borderColor === 'string' &&
      borderColor.length
    ) {
      const mark = ensureMark(unit);
      if (mark) {
        mark.stroke = borderColor;
        mark.strokeWidth = 1;
      }
    }

    if (marks.stack === 'on' || marks.stack === 'off') {
      const target = quantitativeStackTarget(unit.encoding);
      if (target) target.stack = marks.stack === 'on';
    }

    const line = marks.line;
    if ((type === 'line' || type === 'area') && line) {
      const interpolate =
        line.type === 'step'
          ? 'step-after'
          : line.type === 'jump'
            ? 'step'
            : line.type === 'linear'
              ? 'linear'
              : null;

      if (interpolate) {
        const mark = ensureMark(unit);
        if (mark) mark.interpolate = interpolate;
      }
      if (finiteNumber(line.width)) {
        const mark = ensureMark(unit);
        if (mark) mark.strokeWidth = line.width;
      }
      if (line.markers === true) {
        const mark = ensureMark(unit);
        if (mark) mark.point = true;
      }
    }

    if (type === 'text' && labelOptions) {
      const mark = ensureMark(unit);
      if (!mark) return;

      const font = labelOptions.font;
      if (font) {
        if (typeof font.family === 'string' && font.family.length) {
          mark.font = font.family;
        }
        if (finiteNumber(font.size)) mark.fontSize = font.size;
        if (typeof font.color === 'string' && font.color.length) {
          mark.color = font.color;
          mark.fill = font.color;
        }
        if (typeof font.bold === 'boolean') {
          mark.fontWeight = font.bold ? 'bold' : 'normal';
        }
        if (typeof font.italic === 'boolean') {
          mark.fontStyle = font.italic ? 'italic' : 'normal';
        }
      }

      if (
        labelOptions.align === 'left' ||
        labelOptions.align === 'center' ||
        labelOptions.align === 'right'
      ) {
        mark.align = labelOptions.align;
      }

      if (labelOptions.direction === 'up') mark.angle = 270;
      else if (labelOptions.direction === 'down') mark.angle = 90;
      else if (labelOptions.direction === 'horizontal') mark.angle = 0;

      if (labelOptions.which === 'minmax') applyMinMaxLabels(unit);
      else if (labelOptions.which === 'ends') applyEndsLabels(unit);

      if (labelOptions.halo === true) {
        mark.stroke = '#ffffff';
        mark.strokeWidth = 3;
        mark.strokeOpacity = 1;
        mark.strokeJoin = 'round';
        mark.paintOrder = 'stroke';
      }
    }
  });

  if (labelOptions?.matchColor === true) applyMatchColor(result);
  return result;
}

function cardMarkType(type: unknown): string | null {
  switch (type) {
    case 'bar':
    case 'line':
    case 'area':
    case 'circle':
    case 'square':
    case 'text':
      return type;
    case 'pie':
      return 'arc';
    default:
      // Automatic and unsupported card types retain the unit's current mark.
      return null;
  }
}

function measureSearchTerms(label: string): string[] {
  const trimmed = label.trim();
  if (!trimmed) return [];

  const terms = [trimmed.toLowerCase()];
  const open = trimmed.indexOf('(');
  const close = trimmed.lastIndexOf(')');
  if (open >= 0 && close > open) {
    const inner = trimmed.slice(open + 1, close).trim().toLowerCase();
    if (inner && !terms.includes(inner)) terms.push(inner);
  }
  return terms;
}

function channelRefersToMeasure(
  channel: unknown,
  terms: string[],
): boolean {
  if (!isObject(channel)) return false;

  for (const key of ['title', 'field']) {
    const value = channel[key];
    if (typeof value !== 'string') continue;
    const text = value.toLowerCase();
    if (terms.some((term) => text.includes(term))) return true;
  }
  return false;
}

function unitRefersToMeasure(unit: Spec, terms: string[]): boolean {
  if (!isObject(unit.encoding)) return false;
  return (
    channelRefersToMeasure(unit.encoding.x, terms) ||
    channelRefersToMeasure(unit.encoding.y, terms)
  );
}

function applyCardToUnit(
  unit: Spec,
  card: MarksCard,
  sheet: SheetSpec,
): Spec {
  const temporary: Spec = { ...unit };
  const mappedType = cardMarkType(card.type);

  if (mappedType) {
    temporary.mark = isObject(unit.mark)
      ? { ...unit.mark, type: mappedType }
      : { type: mappedType };
  }

  // A card is partial by design. In particular, an omitted size pill must not
  // inherit sheet.marks.size and prevent the card's sizeValue from applying.
  const temporarySheet: SheetSpec = {
    ...sheet,
    marks: card as SheetSpec['marks'],
  };
  return applyMarkOptions(temporary, temporarySheet);
}

function applyCardToLayers(
  node: Spec,
  terms: string[],
  card: MarksCard,
  sheet: SheetSpec,
): void {
  if (Array.isArray(node.layer)) {
    for (let index = 0; index < node.layer.length; index += 1) {
      const unit = node.layer[index];
      if (
        !isObject(unit) ||
        !hasOwn(unit, 'mark') ||
        !unitRefersToMeasure(unit, terms)
      ) {
        continue;
      }
      node.layer[index] = applyCardToUnit(unit, card, sheet);
    }
  }

  for (const child of childSpecs(node)) {
    applyCardToLayers(child, terms, card, sheet);
  }
}

export function applyMarksCards(spec: Spec, sheet: SheetSpec): Spec {
  const result = structuredClone(spec) as Spec;
  const cards = sheet?.marksCards;
  if (!isObject(result) || !isObject(cards)) return result;

  for (const [label, value] of Object.entries(cards)) {
    if (!isObject(value)) continue;
    const terms = measureSearchTerms(label);
    if (!terms.length) continue;
    applyCardToLayers(result, terms, value as MarksCard, sheet);
  }

  return result;
}

/** Label tile > Text: every text mark shows the label template (fields replaced by the mark's values). */
export function applyLabelText(spec: Spec, sheet: SheetSpec, columns: QueryColumn[]): Spec {
  const raw = sheet?.marks?.labelText;
  if (typeof raw !== 'string' || raw.trim() === '') return spec;
  const text = raw.replace(/<\/?(?:b|i|font\b[^<>]*)>/gi, '');
  const expression = tooltipExpression(text, Array.isArray(columns) ? columns : [], sheet);
  if (!expression) return spec;
  const result = structuredClone(spec) as Spec;
  let units = 0;
  forEachUnit(result, (unit) => {
    if (markType(unit.mark) !== 'text' || !isObject(unit.encoding)) return;
    units += 1;
    unit.encoding.text = { field: '__label', type: 'nominal' };
  });
  if (units) {
    const transforms = Array.isArray(result.transform) ? result.transform : [];
    result.transform = [...transforms, { as: '__label', calculate: expression }];
  }
  return result;
}

/** Show tooltips off: no tooltip on any mark (Edit Tooltip > Show tooltips). */
export function applyShowTooltips(spec: Spec, sheet: SheetSpec): Spec {
  if (sheet?.marks?.showTooltips !== false) return spec;
  const result = structuredClone(spec) as Spec;
  forEachUnit(result, (unit) => {
    if (!isObject(unit.encoding)) unit.encoding = {};
    unit.encoding.tooltip = null;
  });
  return result;
}

export function applyTooltipText(
  spec: Spec,
  sheet: SheetSpec,
  columns: QueryColumn[],
): Spec {
  const result = structuredClone(spec) as Spec;
  const text = sheet?.marks?.tooltipText;
  if (
    !isObject(result) ||
    typeof text !== 'string' ||
    text.trim().length === 0
  ) {
    return result;
  }

  const available = Array.isArray(columns) ? columns : [];
  const expression = tooltipExpression(text, available, sheet);
  const referenced = referencedColumns(text, available).map((column) => ({
    field: column.key,
    type: tooltipFieldType(column),
    title: column.name,
  }));
  const useTemplate = expression.length > 0;
  let unitCount = 0;

  forEachUnit(result, (unit) => {
    unitCount += 1;
    if (!isObject(unit.encoding)) unit.encoding = {};

    // Referenced fields are a defensive fallback. A calculated template uses
    // only __tip so its values are not duplicated by the raw field tooltips.
    unit.encoding.tooltip = useTemplate
      ? [{ field: '__tip', type: 'nominal', title: '' }]
      : referenced.map((field) => ({ ...field }));
  });

  if (unitCount && useTemplate) {
    const transforms = Array.isArray(result.transform)
      ? result.transform
      : [];
    result.transform = [
      ...transforms,
      { as: '__tip', calculate: expression },
    ];
  }

  return result;
}

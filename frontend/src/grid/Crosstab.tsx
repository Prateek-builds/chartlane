// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useStore } from '../store';
import { colorScale, formatValue } from '../format';
import { formatWithSpec } from '../formatSpec';
import {
  DEFAULT_DIVERGING,
  DEFAULT_SEQUENTIAL,
  RAMPS,
  rampColor,
} from '../theme/palettes';
import { pillLabel } from '../types';
import type {
  FontSpec,
  FormatSpec,
  PaletteSpec,
  QueryColumn,
  QueryResult,
  SheetSpec,
  SortSpec,
} from '../types';
import { buildCrosstab, flattenRows } from './pivot';
import type {
  Cell,
  Crosstab as CrosstabModel,
  HeaderNode,
  RowEntry,
  RowHeaderCell,
} from './pivot';
import './Crosstab.css';

const ROW_HEIGHT = 28;
const HEADER_HEIGHT = 32;
const ROW_HEADER_WIDTH = 160;
const CELL_WIDTH = 120;
const INK = '#1b2430';
const BAND_COLOR = '#f5f5f5';
const CATEGORICAL = [
  '#2f6fed',
  '#2fb57a',
  '#8b5cf6',
  '#d97706',
  '#0e9494',
  '#d14d68',
  '#64748b',
];
const LEGACY_NUMBER_FORMATS = new Set([
  'auto',
  'number',
  'currency',
  'percent',
  'scientific',
]);
const SHAPE_GLYPHS: Record<string, string> = {
  'triangle-up': '▲',
  'triangle-down': '▼',
  'triangle-left': '◀',
  'triangle-right': '▶',
  circle: '●',
  square: '■',
  diamond: '◆',
  cross: '✚',
  arrow: '➤',
  wedge: '◥',
  stroke: '─',
};
const DEFAULT_SHAPE_GLYPHS = ['●', '■', '▲', '▼', '◆'];
const KPI_BIG_VALUE_STYLE: CSSProperties = {
  fontSize: 28,
  fontWeight: 'bold',
};

type SortDirection = SortSpec['direction'] | 'none';

interface PaneBorder {
  color?: string;
  style?: string;
  width?: number;
}

interface LooseFormatPane {
  font?: FontSpec;
  shading?: string;
  border?: PaneBorder;
  lines?: boolean;
  banding?: boolean;
  zeroLines?: boolean;
  align?: string | null;
  indent?: number | null;
  wrap?: boolean | null;
  colWidth?: number | null;
  rowHeight?: number | null;
  hideRowLabels?: boolean;
  hideColumnLabels?: boolean;
}

export interface CrosstabProps {
  sheet: SheetSpec;
  result: QueryResult;
}

interface HeaderBox {
  node: HeaderNode;
  depth: number;
  start: number;
  span: number;
  rowSpan: number;
}

interface VisibleRow {
  index: number;
  key: string | number;
  start: number;
  size: number;
}

function formatFor(sheet: SheetSpec, name: string): FormatSpec | undefined {
  const formats = sheet.format ?? {};
  const keys = [name];
  const aggregated = /^[A-Z]+\((.*)\)$/.exec(name);
  if (aggregated?.[1]) keys.push(aggregated[1]);

  for (const pill of sheet.measureValues ?? []) {
    if (pill.field === name || pillLabel(pill) === name || pill.alias === name) {
      keys.push(pill.field, pillLabel(pill));
      if (pill.alias) keys.push(pill.alias);
    }
  }

  for (const key of keys) {
    if (formats[key]) return formats[key];
  }
  return undefined;
}

function hasExtendedFormat(spec: FormatSpec): boolean {
  return (
    spec.tableau !== undefined ||
    spec.units !== undefined ||
    spec.prefix !== undefined ||
    spec.suffix !== undefined ||
    spec.negative !== undefined ||
    spec.null !== undefined ||
    spec.date !== undefined ||
    (spec.number != null && !LEGACY_NUMBER_FORMATS.has(spec.number))
  );
}

function formatCell(
  value: unknown,
  sheet: SheetSpec,
  name: string,
  hint?: FormatSpec,
): string {
  const spec = formatFor(sheet, name) ?? hint;
  if (spec && hasExtendedFormat(spec)) {
    return formatWithSpec(value, spec);
  }

  const options: Parameters<typeof formatValue>[1] = {};
  const number = spec?.number;
  if (
    number === 'auto' ||
    number === 'number' ||
    number === 'currency' ||
    number === 'percent' ||
    number === 'scientific'
  ) {
    options.number = number;
  }
  if (spec?.decimals != null) options.decimals = spec.decimals;
  return formatValue(value, options);
}

function fontStyles(font: FontSpec | undefined): CSSProperties {
  const style: CSSProperties = {};
  if (!font) return style;

  if (font.family !== undefined) style.fontFamily = font.family;
  if (font.size !== undefined) style.fontSize = font.size;
  if (font.color !== undefined) style.color = font.color;
  if (font.bold !== undefined) {
    style.fontWeight = font.bold ? 'bold' : 'normal';
  }
  if (font.italic !== undefined) {
    style.fontStyle = font.italic ? 'italic' : 'normal';
  }
  return style;
}

function fontWithFallback(
  font: FontSpec | undefined,
  fallback: FontSpec | undefined,
): FontSpec | undefined {
  if (!font) return fallback;
  if (!fallback) return font;

  return {
    family: font.family ?? fallback.family,
    size: font.size ?? fallback.size,
    color: font.color ?? fallback.color,
    bold: font.bold ?? fallback.bold,
    italic: font.italic ?? fallback.italic,
  };
}

function borderStyles(border: PaneBorder | undefined): CSSProperties {
  if (!border) return {};

  const width = border.width ?? 1;
  const lineStyle = border.style ?? 'solid';
  const color = border.color ?? INK;
  return {
    border: `${width}px ${lineStyle} ${color}`,
    borderWidth: width,
    borderStyle: lineStyle,
    borderColor: color,
  };
}

function borderWithFallback(
  border: PaneBorder | undefined,
  fallback: PaneBorder | undefined,
): PaneBorder | undefined {
  if (!border) return fallback;
  if (!fallback) return border;

  return {
    color: border.color ?? fallback.color,
    style: border.style ?? fallback.style,
    width: border.width ?? fallback.width,
  };
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function positiveNumber(value: unknown): number | undefined {
  const number = finiteNumber(value);
  return number !== undefined && number > 0 ? number : undefined;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function paletteExtent(values: number[], spec: PaletteSpec): [number, number] {
  let dataMin = Infinity;
  let dataMax = -Infinity;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    dataMin = Math.min(dataMin, value);
    dataMax = Math.max(dataMax, value);
  }

  const requestedMin = finiteNumber(spec.min);
  const requestedMax = finiteNumber(spec.max);
  let min =
    requestedMin ??
    (dataMin !== Infinity ? dataMin : requestedMax !== undefined ? requestedMax : 0);
  let max = requestedMax ?? (dataMax !== -Infinity ? dataMax : min);

  if (max < min) {
    [min, max] = [max, min];
  }
  return [min, max];
}

/**
 * Apply the same palette semantics used by the Vega colour configuration to
 * table cell backgrounds. The returned function is pure and clamps values to
 * the effective data/user domain.
 */
function paletteColorScale(
  values: number[],
  spec: PaletteSpec,
): (value: number) => string {
  const defaults =
    RAMPS[spec.type === 'diverging' ? DEFAULT_DIVERGING : DEFAULT_SEQUENTIAL] ??
    RAMPS[DEFAULT_SEQUENTIAL] ??
    ['#e3edf8', '#1f4e79'];
  const low = spec.low ?? defaults[0] ?? '#e3edf8';
  const high = spec.high ?? defaults[defaults.length - 1] ?? '#1f4e79';
  const mid = spec.mid ?? '#f5f5f5';
  const [min, max] = paletteExtent(values, spec);
  const span = max - min;

  const position = (value: number): number => {
    if (!Number.isFinite(value) || span <= 0) return 0.5;
    return clamp01((value - min) / span);
  };

  if (spec.type === 'stepped') {
    const requestedSteps = finiteNumber(spec.steps) ?? 5;
    const steps = Math.max(1, Math.trunc(requestedSteps));
    const colours = Array.from({ length: steps }, (_, index) => {
      const stop = steps === 1 ? 0.5 : index / (steps - 1);
      return rampColor([low, high], stop);
    });
    if (spec.reverse) colours.reverse();

    return (value: number) => {
      const index = Math.min(
        steps - 1,
        Math.max(0, Math.floor(position(value) * steps)),
      );
      return colours[index] ?? colours[0] ?? mid;
    };
  }

  if (spec.type === 'diverging') {
    const lowColour = spec.reverse ? high : low;
    const highColour = spec.reverse ? low : high;
    const requestedCenter = finiteNumber(spec.center);

    if (requestedCenter === undefined) {
      return (value: number) =>
        rampColor([lowColour, mid, highColour], position(value));
    }

    const center = Math.min(max, Math.max(min, requestedCenter));
    return (value: number) => {
      if (!Number.isFinite(value) || span <= 0) return mid;
      const clamped = Math.min(max, Math.max(min, value));
      if (clamped === center) return mid;

      if (clamped < center) {
        const width = center - min;
        const t = width > 0 ? clamp01((clamped - min) / width) : 0;
        return rampColor([lowColour, mid], t);
      }

      const width = max - center;
      const t = width > 0 ? clamp01((clamped - center) / width) : 1;
      return rampColor([mid, highColour], t);
    };
  }

  const stops = spec.reverse ? [high, low] : [low, high];
  return (value: number) => rampColor(stops, position(value));
}

function paneContentStyles(pane: LooseFormatPane | undefined): CSSProperties {
  const style: CSSProperties = {};
  if (!pane) return style;

  const align = pane.align?.trim().toLowerCase();
  if (align && align !== 'automatic') {
    style.textAlign = align as CSSProperties['textAlign'];
  }

  const indent = finiteNumber(pane.indent);
  if (indent !== undefined) style.paddingLeft = indent;

  if (typeof pane.wrap === 'boolean') {
    style.whiteSpace = pane.wrap ? 'normal' : 'nowrap';
  }
  return style;
}

function dataColumnWidthStyles(
  width: number | undefined,
  span = 1,
): CSSProperties {
  if (width === undefined) return {};
  const pixels = width * Math.max(1, span);
  return {
    minWidth: pixels,
    maxWidth: pixels,
  };
}

function orderGrandTotalRow(
  rows: RowEntry[],
  position: string | undefined,
  hasGrandTotal: boolean,
): RowEntry[] {
  if (
    rows.length < 2 ||
    (position !== 'before' && position !== 'after')
  ) {
    return rows;
  }

  let totalIndex = rows.findIndex(
    (entry) =>
      entry.isTotal &&
      entry.headers.some((header) => /grand\s+total/i.test(header.label)),
  );

  // The pivot model emits the grand total after all detail and subtotal rows.
  // If its label is customized, use that final total row as the grand total.
  if (totalIndex < 0 && hasGrandTotal) {
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      if (rows[index]?.isTotal) {
        totalIndex = index;
        break;
      }
    }
  }

  if (totalIndex < 0) return rows;
  const targetIndex = position === 'before' ? 0 : rows.length - 1;
  if (totalIndex === targetIndex) return rows;

  const total = rows[totalIndex];
  if (!total) return rows;
  const remaining = rows.filter((_, index) => index !== totalIndex);
  return position === 'before'
    ? [total, ...remaining]
    : [...remaining, total];
}

function readableText(background: string): string {
  const hex = background.slice(1);
  if (hex.length !== 6) return INK;
  const channel = (offset: number) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  return luminance < 0.36 ? '#ffffff' : INK;
}

function fallbackColumnLabel(ct: CrosstabModel): string {
  for (const row of ct.cells) {
    for (const cell of row) {
      if (cell?.values.length === 1) return cell.values[0]!.name;
      if (cell && cell.values.length > 1) return 'Value';
    }
  }
  return 'Value';
}

function measureFieldFor(
  sheet: SheetSpec,
  label: string,
  nodeField?: string,
): string | null {
  const pills = sheet.measureValues ?? [];
  const pill =
    pills.find(
      (item) =>
        pillLabel(item) === label ||
        item.alias === label ||
        item.field === label ||
        item.field === nodeField,
    ) ??
    pills.find(
      (item) => item.field === /^[A-Z]+\((.*)\)$/.exec(label)?.[1],
    );
  return pill?.field ?? null;
}

function shapeMemberFor(cell: Cell | null): unknown {
  if (!cell?.mark) return undefined;
  const mark = cell.mark as unknown as Record<string, unknown>;
  return Object.prototype.hasOwnProperty.call(mark, 'shape')
    ? mark.shape
    : undefined;
}

function shapeMemberKey(member: unknown): string {
  if (member === null) return 'null:null';
  return `${typeof member}:${String(member)}`;
}

function shapeMemberLabel(member: unknown): string {
  return member === null ? 'null' : String(member);
}

function resultDimensionLabel(value: unknown, column: QueryColumn): string {
  if (value === null || value === undefined) return 'Null';
  const label = String(value);
  return column.alias?.[label] ?? label;
}

function shapePathKey(rowLabels: string[], columnLabels: string[]): string {
  return JSON.stringify([rowLabels, columnLabels]);
}

function columnLabelPaths(
  ct: CrosstabModel,
  columnCount: number,
  headerOffset: number,
): string[][] {
  const paths = Array.from(
    { length: columnCount },
    () => [] as string[],
  );

  const visit = (
    nodes: HeaderNode[],
    start: number,
    parentLabels: string[],
  ) => {
    let offset = start;
    for (const node of nodes) {
      const span = Math.max(1, node.span);
      const labels = [...parentLabels, node.label];
      if (node.children.length) {
        visit(node.children, offset, labels);
      } else {
        for (let column = offset; column < offset + span; column += 1) {
          if (column >= 0 && column < columnCount) {
            paths[column] = labels;
          }
        }
      }
      offset += span;
    }
  };

  visit(ct.colHeaders, headerOffset, []);
  return paths;
}

function headersAt(
  rows: RowEntry[],
  index: number,
  first: number,
): RowHeaderCell[] {
  const entry = rows[index];
  if (!entry || index === 0 || index !== first) return entry?.headers ?? [];

  // If virtualization begins inside a collapsed rowspan, recreate its header
  // for the remaining part of the span rather than leaving a blank gutter.
  return entry.headers.map((header) => {
    if (!header.collapsed) return header;
    let origin = index - 1;
    while (origin >= 0 && rows[origin]?.headers[header.level]?.collapsed) {
      origin -= 1;
    }
    const start = origin >= 0 ? rows[origin]?.headers[header.level] : undefined;
    if (!start || start.collapsed) {
      return { ...header, collapsed: false, rowSpan: 1 };
    }
    const remaining = start.rowSpan - (index - origin);
    return remaining > 0
      ? { ...start, collapsed: false, rowSpan: remaining }
      : header;
  });
}

export function Crosstab({ sheet, result }: CrosstabProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const workbookTheme = useStore((state) => state.workbook?.theme);
  const [containerHeight, setContainerHeight] = useState(0);
  const [containerWidth, setContainerWidth] = useState(0);
  const [localSort, setLocalSort] = useState<{
    source: SheetSpec;
    values: Record<string, SortDirection>;
  }>({ source: sheet, values: {} });
  const ct = useMemo(() => buildCrosstab(sheet, result), [sheet, result]);
  const measureFormatHints = useMemo(() => {
    const hints = new Map<string, FormatSpec>();
    for (const column of result.columns) {
      if (column.role === 'measure' && column.format) {
        hints.set(column.name, column.format);
      }
    }
    return hints;
  }, [result]);
  const baseRows = useMemo(
    () => (ct.flatRows.length ? ct.flatRows : flattenRows(ct)),
    [ct],
  );
  const totalsPosition = result.totals.position ?? sheet.totals.position;
  const hasGrandTotal = Boolean(
    sheet.totals.grandRow || result.totals.grand.length > 0,
  );
  const rows = useMemo(
    () => orderGrandTotalRow(baseRows, totalsPosition, hasGrandTotal),
    [baseRows, totalsPosition, hasGrandTotal],
  );

  const formatPanes = sheet.formatPanes as
    | Record<string, LooseFormatPane>
    | undefined;
  const worksheetPane = formatPanes?.worksheet;
  const gridPane = formatPanes?.grid;
  const rowsPane = formatPanes?.rows;
  const columnsPane = formatPanes?.columns;
  const rootFont = fontWithFallback(
    worksheetPane?.font,
    workbookTheme?.font,
  );
  // The header text's own colour rule reads --xt-header-color, so a font colour set on the pane reaches the labels.
  const withHeaderColor = (style: CSSProperties): CSSProperties =>
    style.color ? ({ ...style, ['--xt-header-color']: style.color } as CSSProperties) : style;
  const rowHeaderFont = withHeaderColor(fontStyles(
    fontWithFallback(rowsPane?.font, rootFont),
  ));
  const columnHeaderFont = withHeaderColor(fontStyles(
    fontWithFallback(columnsPane?.font, rootFont),
  ));
  const gridCellFont = fontStyles(
    fontWithFallback(gridPane?.font, rootFont),
  );
  const rowHeaderContentStyle = paneContentStyles(rowsPane);
  const columnHeaderContentStyle = paneContentStyles(columnsPane);
  const gridCellContentStyle = paneContentStyles(gridPane);
  const rootBackground =
    worksheetPane?.shading ?? gridPane?.shading ?? workbookTheme?.shading;
  const gridBackground =
    gridPane?.shading ?? worksheetPane?.shading ?? workbookTheme?.shading;
  const rootBorder = borderWithFallback(
    worksheetPane?.border ?? gridPane?.border,
    workbookTheme?.border,
  );
  const rootStyle: CSSProperties = {
    ...fontStyles(rootFont),
    ...borderStyles(rootBorder),
  };
  if (rootBackground) rootStyle.backgroundColor = rootBackground;

  const configuredColumnWidth = positiveNumber(gridPane?.colWidth);
  const configuredRowHeight = positiveNumber(gridPane?.rowHeight);
  const cellWidth = configuredColumnWidth ?? CELL_WIDTH;
  const rowHeight = configuredRowHeight ?? ROW_HEIGHT;
  const headerRowHeight = configuredRowHeight ?? HEADER_HEIGHT;
  const hideRowLabels = worksheetPane?.hideRowLabels === true;
  const hideColumnLabels = worksheetPane?.hideColumnLabels === true;

  const bandedRows = useMemo(() => {
    const banded = new Set<number>();
    if (!gridPane?.banding) return banded;

    let dataIndex = 0;
    rows.forEach((entry, index) => {
      if (entry.isTotal) return;
      if (dataIndex % 2 === 1) banded.add(index);
      dataIndex += 1;
    });
    return banded;
  }, [rows, gridPane?.banding]);

  const cellColumns = ct.cells.reduce(
    (max, row) => Math.max(max, row.length),
    0,
  );
  const headerSpan = ct.colHeaders.reduce(
    (sum, node) => sum + Math.max(1, node.span),
    0,
  );
  const columnCount = Math.max(1, cellColumns, headerSpan);
  const headerOffset = Math.max(0, columnCount - headerSpan);
  const headerDepth = Math.max(1, ct.colDepth);
  const headerHeight = headerDepth * headerRowHeight;
  const rowDepth = ct.rowDepth;
  const rowHeadersWidth = rowDepth * ROW_HEADER_WIDTH;
  const baseDataWidth = columnCount * cellWidth;
  const baseGridWidth = rowHeadersWidth + baseDataWidth;
  const fillContainer = containerWidth > baseGridWidth;
  // Keep row headers fixed and scale only the data columns. When there is no
  // spare room, retain their natural widths so the scroll container can scroll.
  const dataCellWidth = fillContainer
    ? (containerWidth - rowHeadersWidth) / columnCount
    : cellWidth;
  const gridWidth = fillContainer ? containerWidth : baseGridWidth;
  const dataCellWidthConstraint =
    configuredColumnWidth !== undefined || fillContainer
      ? dataCellWidth
      : undefined;
  const dataCellWidthStyle = dataColumnWidthStyles(dataCellWidthConstraint);
  const rowHeaderColumns = Array.from(
    { length: rowDepth },
    () => `${ROW_HEADER_WIDTH}px`,
  ).join(' ');
  const gridTemplateColumns = [
    ...Array.from({ length: rowDepth }, () => `${ROW_HEADER_WIDTH}px`),
    ...Array.from({ length: columnCount }, () => `${dataCellWidth}px`),
  ].join(' ');

  const headerModel = useMemo(() => {
    const boxes: HeaderBox[] = [];
    const totalColumns = new Set<number>();
    const visit = (
      nodes: HeaderNode[],
      depth: number,
      start: number,
      parentTotal: boolean,
    ) => {
      let offset = start;
      for (const node of nodes) {
        const span = Math.max(1, node.span);
        const total = parentTotal || Boolean(node.isTotal);
        boxes.push({
          node,
          depth,
          start: offset,
          span,
          rowSpan: node.children.length
            ? 1
            : Math.max(1, headerDepth - depth),
        });
        if (node.children.length) {
          visit(node.children, depth + 1, offset, total);
        } else if (total) {
          for (let column = offset; column < offset + span; column += 1) {
            totalColumns.add(column);
          }
        }
        offset += span;
      }
    };
    visit(ct.colHeaders, 0, headerOffset, false);
    return { boxes, totalColumns };
  }, [ct.colHeaders, headerDepth, headerOffset]);

  const colorModel = useMemo(() => {
    const numbers: number[] = [];
    const categories = new Set<string>();
    for (const row of ct.cells) {
      for (const cell of row) {
        const color = cell?.mark?.color;
        if (typeof color === 'number' && Number.isFinite(color)) {
          numbers.push(color);
        } else if (typeof color === 'string') {
          categories.add(color);
        }
      }
    }
    const palette = sheet.marks?.colorPalette;
    const scale =
      palette && typeof palette === 'object'
        ? paletteColorScale(numbers, palette)
        : colorScale(numbers, 'sequential');
    const categorical = new Map<string, string>();
    [...categories].sort().forEach((value, index) => {
      categorical.set(value, CATEGORICAL[index % CATEGORICAL.length]!);
    });
    return { scale, categorical };
  }, [ct, sheet.marks?.colorPalette]);

  const showShapeGlyphs =
    sheet.marks.type === 'text' && sheet.marks.shape != null;
  const bigValues = (sheet.marks.sizeValue ?? 0) >= 0.7;
  const shapeModel = useMemo(() => {
    const glyphs = new Map<string, string>();
    const membersByPath = new Map<string, unknown>();
    const shapeColumn = result.columns.findIndex(
      (column) => column.shelf === 'shape',
    );
    const rowColumns = result.columns
      .map((column, index) => ({ column, index }))
      .filter((item) => item.column.shelf === 'rows');
    const columnColumns = result.columns
      .map((column, index) => ({ column, index }))
      .filter((item) => item.column.shelf === 'columns');
    const paths = columnLabelPaths(ct, columnCount, headerOffset);
    const palette = sheet.marks.shapePalette ?? {};
    let memberIndex = 0;

    const register = (member: unknown) => {
      if (member === undefined) return;
      const key = shapeMemberKey(member);
      if (glyphs.has(key)) return;

      const label = shapeMemberLabel(member);
      const symbol = Object.prototype.hasOwnProperty.call(palette, label)
        ? palette[label]
        : undefined;
      const paletteGlyph = symbol ? SHAPE_GLYPHS[symbol] : undefined;
      const glyph =
        paletteGlyph ??
        DEFAULT_SHAPE_GLYPHS[memberIndex % DEFAULT_SHAPE_GLYPHS.length]!;
      glyphs.set(key, glyph);
      memberIndex += 1;
    };

    if (showShapeGlyphs) {
      if (shapeColumn >= 0) {
        for (const row of result.rows) {
          const member = row[shapeColumn];
          register(member);
          const rowLabels = rowColumns.map((item) =>
            resultDimensionLabel(row[item.index], item.column),
          );
          const columnLabels = columnColumns.map((item) =>
            resultDimensionLabel(row[item.index], item.column),
          );
          const key = shapePathKey(rowLabels, columnLabels);
          if (!membersByPath.has(key)) {
            membersByPath.set(key, member);
          }
        }
      }

      // Newer pivot models may expose the shape directly on the cell mark.
      // Prefer that representation when available, while retaining support
      // for results whose shape shelf is only present in the source columns.
      for (const row of ct.cells) {
        for (const cell of row) {
          const member = shapeMemberFor(cell);
          if (member !== undefined) register(member);
        }
      }
    }

    const memberFor = (
      cell: Cell,
      entry: RowEntry,
      column: number,
      rowIndex: number,
    ): unknown => {
      if (!showShapeGlyphs) return undefined;
      const marked = shapeMemberFor(cell);
      if (marked !== undefined) return marked;
      if (shapeColumn < 0) return undefined;

      const key = shapePathKey(
        entry.headers.map((header) => header.label),
        paths[column] ?? [],
      );
      if (membersByPath.has(key)) return membersByPath.get(key);

      // A single-source-row KPI has no dimension path to match. The direct
      // row fallback also covers flat one-cell-per-row tables with custom
      // header labels that cannot be joined back to the source labels.
      if (!entry.isTotal && result.rows.length === 1) {
        return result.rows[0]?.[shapeColumn];
      }
      if (
        !entry.isTotal &&
        columnCount === 1 &&
        ct.cells.length === result.rows.length
      ) {
        return result.rows[rowIndex]?.[shapeColumn];
      }
      return undefined;
    };

    return { glyphs, memberFor };
  }, [
    ct,
    columnCount,
    headerOffset,
    result,
    showShapeGlyphs,
    sheet.marks.shapePalette,
  ]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 10,
    scrollMargin: headerHeight,
  });

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const update = () => {
      setContainerHeight(
        element.clientHeight || element.getBoundingClientRect().height,
      );
      setContainerWidth(
        element.clientWidth || element.getBoundingClientRect().width || 0,
      );
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const virtualItems = virtualizer.getVirtualItems();
  const visible: VisibleRow[] =
    containerHeight === 0 || virtualItems.length === 0
      ? Array.from({ length: Math.min(50, rows.length) }, (_, index) => ({
          index,
          key: rows[index]?.key ?? index,
          start: index * rowHeight,
          size: rowHeight,
        }))
      : virtualItems.map((item) => ({
          index: item.index,
          key: String(item.key),
          start: item.start - headerHeight,
          size: item.size,
        }));

  const firstVisible = visible[0]?.index ?? -1;
  const fallbackLabel = fallbackColumnLabel(ct);
  const localDirections = localSort.source === sheet ? localSort.values : {};

  const directionFor = (field: string): SortDirection =>
    localDirections[field] ??
    (sheet.sort ?? []).find((sort) => sort.field === field)?.direction ??
    'none';

  const sortBy = (field: string) => {
    const current = directionFor(field);
    const direction: SortDirection =
      current === 'asc' ? 'desc' : current === 'desc' ? 'none' : 'asc';
    setLocalSort({
      source: sheet,
      values: { ...localDirections, [field]: direction },
    });
    useStore.getState().setSort({
      field,
      by: 'field',
      pill: null,
      // The store accepts "none" at runtime to clear an existing sort.
      direction: direction as SortSpec['direction'],
      order: [],
    });
  };

  const sortControl = (label: string, field: string, className: string) => {
    const direction = directionFor(field);
    return (
      <button
        type="button"
        className={`xt-sort ${className}`}
        data-testid={`xt-sort-${label}`}
        data-direction={direction}
        aria-label={`Sort by ${label}`}
        title={`Sort by ${label}`}
        onClick={() => sortBy(field)}
      >
        <span className="xt-sort-label">{label}</span>
        {(direction === 'asc' || direction === 'desc') && (
          <span className="xt-sort-arrow" aria-hidden="true">
            {direction === 'asc' ? '▲' : '▼'}
          </span>
        )}
      </button>
    );
  };

  const columnLabel = (label: string, nodeField?: string) => {
    const field = measureFieldFor(sheet, label, nodeField);
    return field ? (
      sortControl(label, field, 'xt-header-value')
    ) : (
      <span className="xt-header-value">{label}</span>
    );
  };

  return (
    <div
      className={`crosstab${gridPane?.lines === false ? ' ct-nolines' : ''}`}
      data-testid="crosstab"
      role="grid"
      aria-label={sheet.title || 'Crosstab'}
      aria-rowcount={rows.length + headerDepth}
      aria-colcount={rowDepth + columnCount}
      style={rootStyle}
    >
      <div
        className="xt-scroll"
        ref={scrollRef}
        tabIndex={0}
        style={
          rowDepth === 0 && !hideColumnLabels && ct.colLabels.length > 0
            ? {
                // The field labels (YEAR(Order Date)...) sit in a left gutter
                // so they never take width from the first header cell.
                paddingLeft: Math.min(
                  240,
                  Math.max(...ct.colLabels.map((label) => label.length)) * 6.5 + 16,
                ),
              }
            : undefined
        }
      >
        <div
          className="xt-colheaders"
          role="presentation"
          style={{
            width: gridWidth,
            height: headerHeight,
            gridTemplateColumns,
            gridTemplateRows: `repeat(${headerDepth}, ${headerRowHeight}px)`,
          }}
        >
          {rowDepth > 0 && (
            <div
              className="xt-corner"
              role="columnheader"
              aria-colspan={rowDepth}
              aria-rowspan={headerDepth}
              style={{
                gridColumn: `1 / span ${rowDepth}`,
                gridRow: `1 / span ${headerDepth}`,
              }}
            >
              {!hideColumnLabels && (
                <div
                  className="xt-corner-cols"
                  style={{
                    ...columnHeaderFont,
                    ...columnHeaderContentStyle,
                  }}
                >
                  {ct.colLabels.map((label, index) => (
                    <span key={`${label}:${index}`} title={label}>
                      {label}
                    </span>
                  ))}
                </div>
              )}
              {!hideRowLabels && (
                <div
                  className="xt-corner-rows"
                  style={{ gridTemplateColumns: rowHeaderColumns }}
                >
                  {Array.from({ length: rowDepth }, (_, level) => {
                    const label =
                      ct.rowLabels[level] ?? sheet.rows[level]?.field ?? '';
                    return (
                      <div
                        className="xt-corner-row"
                        key={`${label}:${level}`}
                        title={label}
                        style={{
                          ...rowHeaderFont,
                          ...rowHeaderContentStyle,
                        }}
                      >
                        <span>{label}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {Array.from({ length: headerOffset }, (_, column) => (
            <div
              className="xt-colheader"
              data-testid="xt-colheader"
              role="columnheader"
              key={`implicit-${column}`}
              style={{
                ...columnHeaderFont,
                ...columnHeaderContentStyle,
                ...dataCellWidthStyle,
                gridColumn: `${rowDepth + column + 1} / span 1`,
                gridRow: `${headerDepth} / span 1`,
              }}
            >
              {!hideColumnLabels &&
                rowDepth === 0 &&
                column === 0 &&
                ct.colLabels[0] && (
                  <span className="xt-header-axis">{ct.colLabels[0]}</span>
                )}
              {columnLabel(column === 0 ? fallbackLabel : 'Value')}
            </div>
          ))}

          {headerModel.boxes.map((box) => (
            <div
              className={`xt-colheader${box.node.isTotal ? ' xt-total' : ''}`}
              data-testid="xt-colheader"
              data-field={box.node.field}
              data-level={box.depth}
              role="columnheader"
              aria-colspan={box.span}
              aria-rowspan={box.rowSpan}
              key={`${box.depth}:${box.start}:${box.node.path.join('\u001f')}`}
              title={box.node.label}
              style={{
                ...columnHeaderFont,
                ...columnHeaderContentStyle,
                ...dataColumnWidthStyles(dataCellWidthConstraint, box.span),
                gridColumn: `${rowDepth + box.start + 1} / span ${box.span}`,
                gridRow: `${box.depth + 1} / span ${box.rowSpan}`,
              }}
            >
              {!hideColumnLabels &&
                rowDepth === 0 &&
                box.start === 0 &&
                ct.colLabels[box.depth] && (
                  <span className="xt-header-axis">
                    {ct.colLabels[box.depth]}
                  </span>
                )}
              {(sheet.hideHeaders ?? []).includes(ct.colLabels[box.depth] ?? '')
                ? null
                : columnLabel(box.node.label, box.node.field)}
            </div>
          ))}
        </div>

        <div
          className="xt-body"
          role="presentation"
          style={{
            width: gridWidth,
            height: virtualizer.getTotalSize(),
            backgroundColor: gridBackground,
          }}
        >
          {visible.map((item) => {
            const entry = rows[item.index];
            if (!entry) return null;
            const banded = bandedRows.has(item.index);
            const rowStyle: CSSProperties = {
              top: item.start,
              height: item.size,
              width: gridWidth,
              gridTemplateColumns,
              gridTemplateRows: `${item.size}px`,
            };
            if (banded) rowStyle.backgroundColor = BAND_COLOR;
            else if (gridBackground) rowStyle.backgroundColor = gridBackground;

            return (
              <div
                className={`xt-row${entry.isTotal ? ' xt-total-row' : ''}${
                  banded ? ' ct-band' : ''
                }`}
                role="row"
                key={item.key}
                style={rowStyle}
              >
                {headersAt(rows, item.index, firstVisible).map(
                  (header, level) => {
                    if (header.collapsed) return null;
                    const rowSpan = Math.max(1, header.rowSpan);
                    const field =
                      sheet.rows[header.level]?.field ??
                      sheet.rows[level]?.field ??
                      null;
                    return (
                      <div
                        className={`xt-rowheader${
                          entry.isTotal ? ' xt-total' : ''
                        }`}
                        data-field={field ?? undefined}
                        data-level={header.level}
                        data-testid="xt-rowheader"
                        role="rowheader"
                        aria-colspan={1}
                        aria-rowspan={rowSpan}
                        key={`${item.key}:header:${header.level}`}
                        title={header.label}
                        style={{
                          ...rowHeaderFont,
                          ...rowHeaderContentStyle,
                          left: level * ROW_HEADER_WIDTH,
                          height: item.size * rowSpan,
                          gridArea: `1 / ${level + 1} / auto / span 1`,
                        }}
                      >
                        {(sheet.hideHeaders ?? []).includes(
                          ct.rowLabels[header.level] ?? '',
                        ) ? null : field ? (
                          sortControl(
                            header.label,
                            field,
                            'xt-rowheader-value',
                          )
                        ) : (
                          <span className="xt-rowheader-value">
                            {header.label}
                          </span>
                        )}
                      </div>
                    );
                  },
                )}

                {Array.from({ length: columnCount }, (_, column) => {
                  const cell = entry.cells[column] ?? null;
                  const isTotal = Boolean(
                    entry.isTotal || headerModel.totalColumns.has(column),
                  );
                  const cellStyle: CSSProperties = {
                    ...gridCellFont,
                    ...gridCellContentStyle,
                    ...dataCellWidthStyle,
                    gridArea: `1 / ${rowDepth + column + 1} / auto / span 1`,
                  };

                  if (!cell) {
                    return (
                      <div
                        className={`xt-cell xt-empty${
                          isTotal ? ' xt-total' : ''
                        }`}
                        data-column={column}
                        data-row={item.index}
                        data-testid="xt-cell"
                        role="gridcell"
                        key={`${item.key}:cell:${column}`}
                        style={cellStyle}
                      />
                    );
                  }

                  const numeric =
                    cell.values.length > 0 &&
                    cell.values.every(
                      (value) =>
                        typeof value.value === 'number' ||
                        value.value === null,
                    );
                  if (
                    numeric &&
                    gridCellContentStyle.textAlign === undefined
                  ) {
                    cellStyle.textAlign = 'right';
                  }

                  const markColor = cell.mark?.color;
                  if (
                    typeof markColor === 'number' &&
                    Number.isFinite(markColor)
                  ) {
                    const background = colorModel.scale(markColor);
                    cellStyle.backgroundColor = background;
                    cellStyle.color = readableText(background);
                  } else if (typeof markColor === 'string') {
                    const categorical = colorModel.categorical.get(markColor);
                    if (categorical) cellStyle.color = categorical;
                  }

                  const shapeMember = shapeModel.memberFor(
                    cell,
                    entry,
                    column,
                    item.index,
                  );
                  const glyph =
                    shapeMember === undefined
                      ? undefined
                      : shapeModel.glyphs.get(shapeMemberKey(shapeMember));
                  const glyphStyle: CSSProperties = {};
                  if (
                    sheet.marks.color &&
                    cellStyle.color !== undefined
                  ) {
                    glyphStyle.color = cellStyle.color;
                  }

                  return (
                    <div
                      className={`xt-cell${numeric ? ' xt-numeric' : ''}${
                        isTotal ? ' xt-total' : ''
                      }`}
                      data-column={column}
                      data-row={item.index}
                      data-testid="xt-cell"
                      role="gridcell"
                      key={`${item.key}:cell:${column}`}
                      style={cellStyle}
                    >
                      {cell.values.map((value, valueIndex) => {
                        const valueNumeric =
                          typeof value.value === 'number' ||
                          value.value === null;
                        const text = formatCell(
                          value.value,
                          sheet,
                          value.name,
                          measureFormatHints.get(value.name),
                        );
                        return (
                          <span
                            className={`xt-value${
                              valueNumeric ? ' xt-numeric' : ''
                            }`}
                            key={`${value.name}:${valueIndex}`}
                            style={
                              bigValues ? KPI_BIG_VALUE_STYLE : undefined
                            }
                          >
                            {valueIndex === 0 && glyph && (
                              <span
                                className="xt-glyph"
                                data-testid="xt-glyph"
                                aria-hidden="true"
                                style={glyphStyle}
                              >
                                {glyph}
                              </span>
                            )}
                            <span
                              className="xt-value-text"
                              style={
                                bigValues ? KPI_BIG_VALUE_STYLE : undefined
                              }
                            >
                              {text}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { addCluster, canCluster } from '../cluster';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
} from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { addReferenceLine, REFERENCE_ITEMS } from '../analytics';
import {
  addTrendLine,
  canForecast,
  canTrend,
  defaultForecast,
  isForecastKey,
  isTrendKey,
  setForecast,
  TREND_ITEMS,
} from '../analyticsTrend';
import { AxisDialog } from '../dialogs/AxisDialog';
import { ReferenceLineDialog } from '../dialogs/ReferenceLineDialog';
import { getDragging, useDropTarget } from '../dnd';
import type { DragPayload } from '../dnd';
import { Crosstab } from '../grid/Crosstab';
import { isKpiSheet, KpiText } from '../grid/KpiText';
import { pageColumnIndex, rowsForPage } from '../pagesModel';
import { placeFields } from '../doubleClick';
import { withFieldFormats } from '../fieldFormats';
import { asBoxPlot } from '../showme';
import { useStore } from '../store';
import { useUi } from '../uiStore';
import { MEASURE_NAMES, MEASURE_VALUES, pillFor, pillLabel } from '../types';
import type { Annotation, Field, SortSpec } from '../types';
import type {
  Filter,
  MarkType,
  Pill,
  QueryResult,
  SheetSpec,
} from '../types';
import { activeSort, sortMeasure, sortTarget, toggleSort } from '../sortBy';
import { useSheetQuery } from '../useSheetQuery';
import { VegaView } from '../viz/VegaView';
import type { VegaViewProps } from '../viz/VegaView';
import { CanvasError } from './CanvasError';
import { Annotations, markAnnotation } from './Annotations';
import type { ViewLayout } from '../viz/VegaView';
import { MarkCommands } from './MarkCommands';
import type { MarkSelection } from './MarkCommands';
import { keepOnlyTargets, rowsOfSelection, tupleFilter } from '../viz/tuples';
import { fetchFullData, formatCell } from './viewData';
import type { FullData } from './viewData';
import type { MarkTuple } from '../viz/tuples';
import { StatusBar } from './StatusBar';
import './Canvas.css';

interface MarkEvent {
  field: string;
  values: string[];
  tuples?: MarkTuple[];
  x: number;
  y: number;
}

interface VegaViewWithMarkEventsProps extends VegaViewProps {
  onHover?: (ev: MarkEvent | null) => void;
  onMenu?: (ev: MarkEvent) => void;
}

export interface CanvasProps {
  sheetName?: string;
  /** Zero-based page to display when the sheet uses the Pages shelf. */
  pageIndex?: number;
  extraFilters?: Filter[];
  onSelect?: (selection: Record<string, unknown>) => void;
  onHover?: (ev: MarkEvent | null) => void;
  onMenu?: (ev: MarkEvent) => void;
  highlight?: Record<string, unknown> | null;
  showLegend?: boolean;
  showTitle?: boolean;
  showCaption?: boolean;
  titleOverride?: string;
  /** Dashboards hide the per-sheet status bar. */
  showStatusBar?: boolean;
  /** The server viewer: clicking marks shows Keep Only / Exclude / Group Members / View Data for this sheet (no editing of the workbook). */
  markCommands?: boolean;
}

interface VegaSelection {
  field: string;
  values: string[];
  tuples?: MarkTuple[];
}

type AxisKey = 'columns' | 'rows';

interface AxisMenuState {
  key: AxisKey;
  x: number;
  y: number;
}

type WorksheetPaneFormat = NonNullable<SheetSpec['formatPanes']>[string] & {
  showTitle?: boolean;
  showCaption?: boolean;
  caption?: string | null;
};

function axisKeyFromLabel(label: string | null): AxisKey | null {
  if (label?.startsWith('X-axis')) return 'columns';
  if (label?.startsWith('Y-axis')) return 'rows';
  return null;
}

function axisKeyFromTarget(target: EventTarget | null): AxisKey | null {
  if (!(target instanceof Element)) return null;

  const axisGroup = target.closest('g.role-axis');
  if (!axisGroup) return null;

  const directKey = axisKeyFromLabel(axisGroup.getAttribute('aria-label'));
  if (directKey) return directKey;

  const describedAxes = axisGroup.querySelectorAll(
    '.role-axis[aria-roledescription]',
  );
  for (const describedAxis of Array.from(describedAxes)) {
    const key = axisKeyFromLabel(describedAxis.getAttribute('aria-label'));
    if (key) return key;
  }

  return null;
}

function axisKeyFromHitTest(
  container: Element,
  clientX: number,
  clientY: number,
): AxisKey | null {
  const axisGroups = container.querySelectorAll('g.role-axis');

  for (const axisGroup of Array.from(axisGroups)) {
    const rect = axisGroup.getBoundingClientRect();
    const containsPoint =
      clientX >= rect.left - 6 &&
      clientX <= rect.right + 6 &&
      clientY >= rect.top - 6 &&
      clientY <= rect.bottom + 6;

    if (containsPoint) {
      return axisKeyFromLabel(axisGroup.getAttribute('aria-label'));
    }
  }

  return null;
}

function placedPills(sheet: SheetSpec): Pill[] {
  const { marks } = sheet;
  return [
    ...sheet.columns,
    ...sheet.rows,
    ...sheet.measureValues,
    marks.color,
    marks.size,
    marks.shape,
    marks.angle,
    ...marks.label,
    ...marks.detail,
    ...marks.tooltip,
  ].filter((pill): pill is Pill => pill !== null);
}

function isContinuousMeasurePill(pill: Pill): boolean {
  return (
    !pill.discrete &&
    pill.date == null &&
    Boolean(pill.agg) &&
    pill.agg !== 'NONE'
  );
}

function isDimensionPill(pill: Pill, result: QueryResult | null): boolean {
  if (pill.field === MEASURE_VALUES) return false;
  if (pill.field === MEASURE_NAMES) return true;

  const column =
    result?.columns.find(
      (candidate) =>
        candidate.field === pill.field &&
        candidate.agg === pill.agg &&
        candidate.discrete === pill.discrete,
    ) ?? result?.columns.find((candidate) => candidate.field === pill.field);

  return column ? column.role === 'dimension' : pill.agg === 'NONE';
}

function effectiveMarkType(
  sheet: SheetSpec,
  dimensionsOnly: boolean,
): MarkType {
  if (sheet.marks.type !== 'automatic') return sheet.marks.type;
  return dimensionsOnly ? 'text' : 'bar';
}

/**
 * Give page animations a common measure-axis domain. The extents always come
 * from the unfiltered result, and only the renderer's sheet copy is changed.
 */
function withFixedPageAxes(
  sheet: SheetSpec,
  result: QueryResult,
  mark: MarkType,
): SheetSpec {
  const axes: NonNullable<SheetSpec['axes']> = {
    ...(sheet.axes ?? {}),
  };
  let changed = false;
  const extents: Record<string, [number, number]> = {};

  for (const key of ['rows', 'columns'] as const) {
    if (sheet.axes?.[key]?.range === 'fixed') continue;
    if (!sheet[key].some(isContinuousMeasurePill)) continue;

    // Several measures on one shelf are separate panes, each with its own scale: a fixed range taken from the
    // first one would squash the others (a Profit line flat on Sales' 0 to 6M). Each keeps its own range over all
    // pages instead, so the axes do not jump from page to page.
    const measureColumns = result.columns.filter((column) => column.shelf === key && column.role === 'measure');
    if (measureColumns.length > 1) {
      for (const column of measureColumns) {
        const at = result.columns.indexOf(column);
        let low: number | null = null;
        let high: number | null = null;
        for (const row of result.rows) {
          const value = row[at];
          if (typeof value !== 'number' || !Number.isFinite(value)) continue;
          low = low === null ? value : Math.min(low, value);
          high = high === null ? value : Math.max(high, value);
        }
        if (low !== null && high !== null) {
          extents[column.key] = [low, high];
          changed = true;
        }
      }
      continue;
    }
    if (measureColumns.length !== 1) continue;
    const columnIndex = result.columns.indexOf(measureColumns[0]!);

    let min: number | null = null;
    let max: number | null = null;

    for (const row of result.rows) {
      const value = row[columnIndex];
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;

      min = min === null ? value : Math.min(min, value);
      max = max === null ? value : Math.max(max, value);
    }

    if (min === null || max === null) continue;

    const axisMin =
      (mark === 'bar' || mark === 'area') && min > 0 ? 0 : min;

    axes[key] = {
      ...axes[key],
      range: 'fixed',
      min: axisMin,
      max,
    };
    changed = true;
  }

  return changed ? { ...sheet, axes, ...(Object.keys(extents).length ? { pageExtents: extents } : {}) } : sheet;
}

function highlightTuplesOf(
  highlight: Record<string, unknown> | null | undefined,
): MarkTuple[] | undefined {
  const tuples = highlight?.tuples;
  return Array.isArray(tuples) && tuples.length ? (tuples as MarkTuple[]) : undefined;
}

function highlightValues(
  highlight: Record<string, unknown> | null | undefined,
): string[] | undefined {
  if (!highlight) return undefined;

  if (Array.isArray(highlight.values)) {
    return highlight.values.length
      ? highlight.values.map((value) => String(value))
      : undefined;
  }

  const values: unknown[] = [];
  for (const value of Object.values(highlight)) {
    if (Array.isArray(value)) values.push(...value);
  }
  return values.length ? values.map((value) => String(value)) : undefined;
}

export function Canvas({
  sheetName,
  pageIndex,
  extraFilters,
  onSelect,
  onHover,
  onMenu,
  highlight,
  showLegend = true,
  showTitle = true,
  showCaption = true,
  titleOverride,
  showStatusBar = true,
  markCommands = false,
}: CanvasProps) {
  const workbook = useStore((state) => state.workbook);
  const activeTab = useStore((state) => state.activeTab);
  const setAxis = useStore((state) => state.setAxis);
  const replaceSheet = useStore((state) => state.replaceSheet);
  const name = sheetName ?? activeTab;
  const sheet = workbook.sheets[name];
  const { result, loading, error, reload } = useSheetQuery(sheetName, {
    filters: extraFilters,
  });
  const pagesPill = sheet?.pages;
  const pagesHistory = sheet?.pagesUi?.history;
  const displayResult = useMemo(() => {
    if (!result || !pagesPill) return result;
    if (pageColumnIndex(result) < 0 && !result.pages) return result;

    return rowsForPage(result, pageIndex ?? 0, pagesHistory).result;
  }, [pageIndex, pagesHistory, pagesPill, result]);
  // Editor worksheets pick marks themselves (dashboards pass onSelect).
  const [picked, setPicked] = useState<MarkSelection | null>(null);
  // Dashboard sources keep their own clicked marks lit, like Tableau.
  const [dashPicked, setDashPicked] = useState<{ values: string[]; tuples?: MarkTuple[] } | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const pickingHere = sheetName === undefined && onSelect === undefined;
  useEffect(() => {
    if (!picked) return;
    const outside = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (
        target?.closest('[data-testid=mark-commands]') ||
        target?.closest('[data-testid=vega-view]')
      ) {
        return;
      }
      setPicked(null);
    };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [picked]);
  const legendPick = useUi((state) => state.legendPick);
  const setLegendPickUi = useUi((state) => state.setLegendPick);
  const legendValues = legendPick && legendPick.sheet === name ? legendPick.values : undefined;
  const highlighterOpen = useUi((state) => state.highlighterOpen);
  const highlightQuery = useUi((state) => state.highlightQuery);
  // Highlighter card: members of any dimension containing the typed text.
  const highlighted = useMemo(() => {
    const needle = highlightQuery.trim().toLowerCase();
    if (!highlighterOpen || needle === '' || !displayResult) return undefined;
    const found = new Set<string>();
    displayResult.columns.forEach((column, index) => {
      if (column.role !== 'dimension') return;
      for (const row of displayResult.rows) {
        const value = String(row[index]);
        if (value.toLowerCase().includes(needle)) found.add(value);
      }
    });
    return found.size > 0 ? [...found] : ['\u0000none'];
  }, [highlighterOpen, highlightQuery, displayResult]);
  const [axisMenu, setAxisMenu] = useState<AxisMenuState | null>(null);
  const [editingAxis, setEditingAxis] = useState<AxisKey | null>(null);
  const axisMenuRef = useRef<HTMLDivElement>(null);

  // Table / Pane / Cell drop zones show while a reference item is dragged over the view.
  const [zonesOn, setZonesOn] = useState(false);
  const pickingHereRef = useRef(false);
  const hasContentRef = useRef(false);
  // A field dragged over a drawn view shows drop zones: dual axis / shared axis (measure), Rows / Columns headers (dimension).
  const [dragField, setDragField] = useState<Field | null>(null);
  const fieldZone = useRef<'dual' | 'combine' | 'rows' | 'columns' | null>(null);
  useEffect(() => {
    // The zones show from the start of the drag, wherever it began (data pane, shelf), not only once it enters the view.
    const start = () => {
      setTimeout(() => {
        const dragged = getDragging();
        if (dragged?.kind === 'field' && pickingHereRef.current) setDragField(dragged.field);
      }, 0);
    };
    window.addEventListener('dragstart', start, true);
    return () => window.removeEventListener('dragstart', start, true);
  }, []);
  useEffect(() => {
    // Deferred: unmounting the zones inside the capture phase would drop the drop event itself.
    const off = () => { setTimeout(() => { setZonesOn(false); setDragField(null); }, 0); };
    window.addEventListener('drop', off, true);
    window.addEventListener('dragend', off, true);
    return () => {
      window.removeEventListener('drop', off, true);
      window.removeEventListener('dragend', off, true);
    };
  }, []);
  const legendSelection = useUi((state) => state.legendSelection);
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [headerMenu, setHeaderMenu] = useState<{ field: string; member: string; x: number; y: number } | null>(null);
  const [aliasDraft, setAliasDraft] = useState<{ field: string; member: string; value: string } | null>(null);
  const lastHover = useRef<MarkEvent | null>(null);
  const [viewData, setViewData] = useState<{ columns: string[]; rows: unknown[][]; sel?: { field: string; values: string[]; tuples?: MarkTuple[] } } | null>(null);
  const [viewTab, setViewTab] = useState<'summary' | 'full'>('summary');
  const [fullData, setFullData] = useState<(FullData & { error?: string }) | null>(null);
  const [layout, setLayout] = useState<ViewLayout | null>(null);
  const [annotationDraft, setAnnotationDraft] = useState<Annotation | null>(null);
  const [annotateMenu, setAnnotateMenu] = useState<{ x: number; y: number; px: number; py: number; w: number; h: number; mark: MarkEvent | null } | null>(null);
  const dropScope = useRef<'table' | 'pane' | 'cell' | null>(null);
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [lineMenu, setLineMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const upsertReferenceLine = useStore((state) => state.upsertReferenceLine);
  const analyticsDropTarget = useDropTarget<DragPayload>(
    (payload, event) => {
      // A field dropped on the view places itself like a double-click (Tableau's drop zones, simplified).
      if (payload.kind === 'field' && sheet && pickingHere) {
        // The zone under the pointer; if the zones were not hit (or not drawn), the edge of the view decides.
        let zone = fieldZone.current;
        if (!zone && hasContent && event?.currentTarget) {
          const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
          const nearLeft = event.clientX < rect.left + 100;
          const nearRight = event.clientX > rect.right - 70;
          const nearTop = event.clientY < rect.top + 60;
          const nearBottom = event.clientY > rect.bottom - 60;
          if (payload.field.role === 'measure') {
            if (sheet.rows.some(isContinuousMeasurePill)) zone = nearRight ? 'dual' : nearLeft ? 'combine' : null;
            else if (sheet.columns.some(isContinuousMeasurePill)) zone = nearTop ? 'dual' : nearBottom ? 'combine' : null;
          } else {
            zone = nearLeft ? 'rows' : nearBottom ? 'columns' : null;
          }
        }
        fieldZone.current = null;
        const dropped = payload.fields?.length ? payload.fields : [payload.field];
        if (zone) {
          let next = sheet;
          const measureShelf: 'rows' | 'columns' = sheet.rows.some(isContinuousMeasurePill) ? 'rows' : 'columns';
          for (const field of dropped) {
            if ((zone === 'dual' || zone === 'combine') && field.role === 'measure') {
              next = { ...next, [measureShelf]: [...next[measureShelf], pillFor(field)] };
            } else if ((zone === 'rows' || zone === 'columns') && (field.role !== 'measure' || (!sheet.rows.some(isContinuousMeasurePill) && !sheet.columns.some(isContinuousMeasurePill)))) {
              next = { ...next, [zone]: [...next[zone], pillFor(field)] };
            } else {
              next = placeFields(next, [field]);
            }
          }
          if (zone === 'dual') next = { ...next, dualAxis: true, combinedAxis: false };
          if (zone === 'combine') next = { ...next, dualAxis: false, combinedAxis: true };
          replaceSheet(next);
          return;
        }
        replaceSheet(placeFields(sheet, dropped));
        return;
      }
      if (payload.kind !== 'analytics' || !sheet) return;

      if (isTrendKey(payload.key)) {
        const trendItem = TREND_ITEMS.find(
          (candidate) => candidate.key === payload.key,
        );
        if (!trendItem || !canTrend(sheet)) return;

        const firstContinuousMeasure = placedPills(sheet).find(
          isContinuousMeasurePill,
        );
        replaceSheet(
          addTrendLine(sheet, trendItem.model, firstContinuousMeasure),
        );
        return;
      }

      if (payload.key === 'cluster') {
        if (canCluster(sheet)) replaceSheet(addCluster(sheet));
        return;
      }

      if (isForecastKey(payload.key)) {
        if (canForecast(sheet)) {
          replaceSheet(setForecast(sheet, defaultForecast()));
        }
        return;
      }

      // Totals dragged from the Analytics pane: grand totals on.
      if (payload.key === 'totals') {
        replaceSheet({ ...sheet, totals: { ...sheet.totals, grandRow: true, grandColumn: true } });
        return;
      }

      // Box Plot: a real box-and-whisker per member, not a distribution band over the whole axis.
      if (payload.key === 'boxplot') {
        if (sheet.rows.some(isContinuousMeasurePill) || sheet.columns.some(isContinuousMeasurePill)) replaceSheet(asBoxPlot(sheet));
        return;
      }

      const item = REFERENCE_ITEMS.find(
        (candidate) => candidate.key === payload.key,
      );
      if (!item) return;

      const columnMeasure = sheet.columns.find(
        (pill) => pill.agg !== 'NONE',
      );
      const axis: AxisKey = columnMeasure ? 'columns' : 'rows';
      const pill =
        columnMeasure ??
        sheet.rows.find((candidate) => candidate.agg !== 'NONE');

      if (!pill) return;

      const next = addReferenceLine(sheet, item, axis, pill);
      const scope = dropScope.current;
      dropScope.current = null;
      const lines = next.referenceLines ?? [];
      const created = lines[lines.length - 1];
      if (created && scope) created.scope = scope;
      replaceSheet(next);
      // Reference Line and Constant Line open their Edit dialog straight away (the constant asks for its value), like Tableau.
      if (created && (item.key === 'refline' || item.key === 'constant')) setEditingLineId(created.id);
    },
    (payload) => payload.kind === 'analytics' || (payload.kind === 'field' && pickingHere),
  );

  const pills = sheet ? placedPills(sheet) : [];
  const hasContent = pills.length > 0;
  hasContentRef.current = hasContent;
  pickingHereRef.current = pickingHere;
  const rawTitle = titleOverride ?? (sheet?.title || name || 'Sheet');
  // Edit Title can insert <Sheet Name> (Tableau's Insert menu).
  const title = rawTitle.replace(/<Sheet Name>/gi, name ?? '');
  const worksheet = sheet?.formatPanes?.worksheet as
    | WorksheetPaneFormat
    | undefined;
  const displayTitle = showTitle && worksheet?.showTitle !== false;
  const caption =
    typeof worksheet?.caption === 'string' ? worksheet.caption.trim() : '';
  const displayCaption =
    showCaption && worksheet?.showCaption === true && caption.length > 0;

  const titleStyle: CSSProperties = {};
  const titleFont = worksheet?.font;
  if (titleFont?.family !== undefined) {
    titleStyle.fontFamily = titleFont.family;
  }
  if (titleFont?.size !== undefined) {
    titleStyle.fontSize = titleFont.size;
  }
  if (titleFont?.color !== undefined) {
    titleStyle.color = titleFont.color;
  }
  if (titleFont?.bold !== undefined) {
    titleStyle.fontWeight = titleFont.bold ? 'bold' : 'normal';
  }
  if (titleFont?.italic !== undefined) {
    titleStyle.fontStyle = titleFont.italic ? 'italic' : 'normal';
  }
  if (worksheet?.shading !== undefined) {
    titleStyle.backgroundColor = worksheet.shading;
  }

  useEffect(() => {
    if (!axisMenu) return;

    const handleOutsideClick = (event: MouseEvent) => {
      const menu = axisMenuRef.current;
      const target = event.target;
      if (menu && target instanceof Node && menu.contains(target)) return;
      setAxisMenu(null);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setAxisMenu(null);
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('click', handleOutsideClick);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('click', handleOutsideClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [axisMenu]);

  const handleChartContextMenu = (
    event: ReactMouseEvent<HTMLDivElement>,
  ) => {
    // A reference line or its label opens the line menu (Edit…, Format…, Remove), not the mark menu.
    if (pickingHere && sheet) {
      const tagged = Array.from(event.currentTarget.querySelectorAll<SVGElement>('[aria-label^="refline:"]'));
      const onLine = tagged.find((el) => {
        const r = el.getBoundingClientRect();
        return event.clientX >= r.left - 4 && event.clientX <= r.right + 4 && event.clientY >= r.top - 4 && event.clientY <= r.bottom + 4;
      });
      const lineId = onLine?.getAttribute('aria-label')?.slice('refline:'.length);
      if (lineId && (sheet.referenceLines ?? []).some((line) => line.id === lineId)) {
        event.preventDefault();
        setLineMenu({ id: lineId, x: event.clientX, y: event.clientY });
        return;
      }
    }
    // A dimension header (Furniture, East…) has its own menu: Sort, Hide / Show Header, Edit Alias.
    if (pickingHere && sheet && displayResult) {
      const labels = Array.from(event.currentTarget.querySelectorAll<SVGTextElement>('.role-axis-label text, .role-row-header text, .role-column-header text'));
      const hit = labels.find((el) => {
        const r = el.getBoundingClientRect();
        return event.clientX >= r.left - 2 && event.clientX <= r.right + 2 && event.clientY >= r.top - 2 && event.clientY <= r.bottom + 2;
      });
      const text = hit?.textContent?.trim();
      const column = text
        ? displayResult.columns.find(
            (c) => c.role === 'dimension' && displayResult.rows.some((row) => String(row[displayResult.columns.indexOf(c)]) === text),
          )
        : undefined;
      if (text && column) {
        event.preventDefault();
        setHeaderMenu({ field: column.field, member: text, x: event.clientX, y: event.clientY });
        return;
      }
    }
    const key =
      axisKeyFromTarget(event.target) ??
      axisKeyFromHitTest(
        event.currentTarget,
        event.clientX,
        event.clientY,
      );
    if (!key) {
      // Right-click on the plot (editor worksheets only): Annotate > Mark / Point / Area.
      if (pickingHere && sheet) {
        const rect = event.currentTarget.getBoundingClientRect();
        event.preventDefault();
        setAnnotateMenu({
          x: event.clientX,
          y: event.clientY,
          px: event.clientX - rect.left,
          py: event.clientY - rect.top,
          w: rect.width,
          h: rect.height,
          mark: lastHover.current,
        });
      }
      return;
    }

    event.preventDefault();
    setAxisMenu({
      key,
      x: event.clientX,
      y: event.clientY,
    });
  };

  const renderView = () => {
    if (!sheet || !hasContent) {
      return (
        <div className="chartlane-canvas__empty" data-testid="canvas-empty">
          Drop fields here to build a view
        </div>
      );
    }

    if (error && !result) return null;

    if (loading || !displayResult) {
      return (
        <div
          className="chartlane-canvas__loading"
          data-testid="canvas-loading"
          role="status"
          aria-label="Loading view"
        >
          <span className="chartlane-canvas__shimmer" />
          <span className="chartlane-canvas__shimmer" />
          <span className="chartlane-canvas__shimmer" />
        </div>
      );
    }

    if (isKpiSheet(sheet, displayResult)) {
      return <KpiText sheet={withFieldFormats(sheet, workbook.datasources)} result={displayResult} />;
    }

    const dimensionsOnly = pills.every((pill) =>
      isDimensionPill(pill, displayResult),
    );
    const effectiveMark = effectiveMarkType(sheet, dimensionsOnly);
    const useCrosstab =
      effectiveMark === 'text' ||
      sheet.marks.type === 'text' ||
      dimensionsOnly;

    if (useCrosstab) {
      return <Crosstab sheet={withFieldFormats(sheet, workbook.datasources)} result={displayResult} />;
    }

    const defaultsApplied = withFieldFormats(sheet, workbook.datasources);
    const viewSheet =
      result && pagesPill && displayResult !== result
        ? withFixedPageAxes(defaultsApplied, result, effectiveMark)
        : defaultsApplied;

    const pickMarks = (selection: VegaSelection | null) => {
      if (legendValues) setLegendPickUi(null);
      setPicked(
        selection
          ? {
              field: selection.field,
              values: selection.values,
              tuples: selection.tuples,
              x: pointer.current.x,
              y: pointer.current.y,
            }
          : null,
      );
    };
    const handleSelect = onSelect
      ? (selection: VegaSelection | null) => {
          if (legendValues) setLegendPickUi(null);
          // The server viewer also shows the mark commands on a dashboard's sheets.
          if (markCommands) pickMarks(selection);
          setDashPicked(selection && selection.values.length ? { values: selection.values, tuples: selection.tuples } : null);
          onSelect(
            selection
              ? { field: selection.field, values: selection.values, ...(selection.tuples ? { tuples: selection.tuples } : {}) }
              : {},
          );
        }
      : pickingHere || markCommands
        ? pickMarks
        : undefined;

    const viewProps: VegaViewWithMarkEventsProps = {
      sheet: viewSheet,
      result: displayResult,
      onSelect: handleSelect,
      onLayout: setLayout,
      onHover: (ev) => {
        lastHover.current = ev;
        onHover?.(ev);
      },
      onMenu,
      onReorder: pickingHere && sheet
        ? (field, order, parent, siblings) => {
            const others = (sheet.sort ?? []).filter((item) => item.field !== field);
            const existing = (sheet.sort ?? []).find((item) => item.field === field);
            // Dragging a header sets a Manual sort of that dimension: one order for all, or for its parent member only.
            const entry: SortSpec = parent
              ? {
                  field,
                  by: 'manual',
                  pill: null,
                  direction: 'asc',
                  order: [],
                  parent: parent.field,
                  orders: {
                    ...Object.fromEntries((siblings ?? []).map((pane) => [pane.value, pane.order])),
                    ...(existing?.parent === parent.field ? existing.orders : {}),
                    [parent.value]: order,
                  },
                }
              : { field, by: 'manual', pill: null, direction: 'asc', order };
            replaceSheet({ ...sheet, sort: [...others, entry] });
          }
        : undefined,
      highlight: picked
        ? picked.values
        : legendValues ?? dashPicked?.values ?? (legendSelection.length ? legendSelection : null) ?? highlighted ?? highlightValues(highlight),
      highlightTuples: picked
        ? picked.tuples
        : legendValues || (!dashPicked && (legendSelection.length || highlighted))
          ? undefined
          : dashPicked
            ? dashPicked.tuples
            : highlightTuplesOf(highlight),
      showLegend,
    };

    return <VegaView {...viewProps} />;
  };

  return (
    <section
      className="chartlane-canvas"
      data-testid="canvas"
      aria-busy={loading || undefined}
      onMouseDownCapture={(event) => {
        pointer.current = { x: event.clientX, y: event.clientY };
      }}
    >
      {picked &&
        // In the body, not in the view: a dashboard scales its zones with a transform, which would move and cover a fixed bar.
        createPortal(
          <MarkCommands selection={picked} sheetName={name} viewer={markCommands} onDone={() => setPicked(null)} />,
          document.body,
        )}
      <header className="chartlane-canvas__header">
        {displayTitle && (
          <h2
            className="chartlane-canvas__title"
            data-testid="canvas-title"
            style={titleStyle}
            onDoubleClick={() => pickingHere && sheet && setTitleDraft(rawTitle)}
          >
            {title}
          </h2>
        )}
      </header>

      {error && <CanvasError message={error} onRetry={reload} />}

      <div
        className={`chartlane-canvas__body${
          analyticsDropTarget.isOver ? ' drop-over' : ''
        }`}
        data-testid="canvas-body"
        data-drop-over={analyticsDropTarget.isOver || undefined}
        onContextMenu={handleChartContextMenu}
        onDragEnterCapture={() => {
          const d = getDragging() as { kind?: string; key?: string } | null;
          if (d?.kind === 'analytics' && REFERENCE_ITEMS.some((i) => i.key === d.key)) setZonesOn(true);
          const dragged = getDragging();
          if (dragged?.kind === 'field' && pickingHere && sheet && hasContent) setDragField(dragged.field);
        }}
        onDoubleClick={(event) => {
          const key = axisKeyFromTarget(event.target) ?? axisKeyFromHitTest(event.currentTarget, event.clientX, event.clientY);
          if (key) setEditingAxis(key);
        }}
        {...analyticsDropTarget.props}
      >
        {renderView()}
        {sheet && (
          <Annotations
            sheet={sheet}
            editable={pickingHere}
            layout={layout}
            onChange={(annotations) => replaceSheet({ ...sheet, annotations })}
          />
        )}
        {dragField && sheet && (
          <div data-testid="field-drop-zones" style={{ position: 'absolute', inset: 0, zIndex: 20, pointerEvents: 'none' }}>
            {(() => {
              const zoneStyle = (color: string, extra: CSSProperties): CSSProperties => ({
                position: 'absolute',
                pointerEvents: 'auto',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 600,
                fontSize: 12,
                color,
                background: 'rgba(120,160,120,.12)',
                border: `2px dotted ${color}`,
                ...extra,
              });
              const zone = (id: 'dual' | 'combine' | 'rows' | 'columns', label: string, color: string, extra: CSSProperties) => (
                <div
                  key={id}
                  data-testid={`field-zone-${id}`}
                  onDragEnter={() => { fieldZone.current = id; }}
                  onDragOver={() => { fieldZone.current = id; }}
                  onDragLeave={() => { if (fieldZone.current === id) fieldZone.current = null; }}
                  style={zoneStyle(color, extra)}
                >
                  {label}
                </div>
              );
              if (dragField.role === 'measure') {
                const onRows = sheet.rows.some(isContinuousMeasurePill);
                const onColumns = sheet.columns.some(isContinuousMeasurePill);
                // Nothing to share an axis with yet: the guides are plain Rows / Columns targets.
                if (!onRows && !onColumns) {
                  return (
                    <>
                      {zone('rows', 'Rows', '#3f9a3f', { left: 0, top: 0, bottom: 44, width: 90 })}
                      {zone('columns', 'Columns', '#3f9a3f', { bottom: 0, left: 100, right: 0, height: 44 })}
                    </>
                  );
                }
                return (
                  <>
                    {zone('dual', 'Dual axis', '#3f9a3f', onRows ? { right: 0, top: 0, bottom: 44, width: 70 } : { top: 0, left: 100, right: 0, height: 56 })}
                    {zone('combine', 'Shared axis', '#2f6fb0', onRows ? { left: 0, top: 0, bottom: 44, width: 70 } : { bottom: 0, left: 100, right: 0, height: 44 })}
                  </>
                );
              }
              return (
                <>
                  {zone('rows', 'Rows', '#2f6fb0', { left: 0, top: 0, bottom: 44, width: 90 })}
                  {zone('columns', 'Columns', '#2f6fb0', { bottom: 0, left: 100, right: 0, height: 44 })}
                </>
              );
            })()}
          </div>
        )}
        {zonesOn && (
          <div data-testid="ref-drop-zones" style={{ position: 'absolute', inset: 0, zIndex: 20, display: 'flex', gap: 8, padding: 12, pointerEvents: 'none' }}>
            {(['table', 'pane', 'cell'] as const).map((scope) => (
              <div
                key={scope}
                data-testid={`ref-zone-${scope}`}
                onDragEnter={() => { dropScope.current = scope; }}
                onDragOver={() => { dropScope.current = scope; }}
                style={{ flex: 1, pointerEvents: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(78,121,167,.15)', border: '2px dashed #4e79a7', fontWeight: 600, color: '#1f4e79' }}
              >
                {scope === 'table' ? 'Table' : scope === 'pane' ? 'Pane' : 'Cell'}
              </div>
            ))}
          </div>
        )}
        {sheet && sortTarget(sheet) && sortMeasure(sheet) && (
          <button
            type="button"
            className="chartlane-axis-sort"
            data-testid="axis-sort"
            aria-label="Sort by axis"
            title={
              activeSort(sheet)?.direction === 'asc'
                ? 'Sorted ascending: click for descending'
                : activeSort(sheet)?.direction === 'desc'
                ? 'Sorted descending: click to clear'
                : 'Sort by this axis'
            }
            onClick={() => {
              const dir = activeSort(sheet)?.direction;
              useStore
                .getState()
                .replaceSheet(toggleSort(sheet, dir === 'asc' ? 'desc' : dir === 'desc' ? 'desc' : 'asc'));
            }}
          >
            {activeSort(sheet)?.direction === 'desc' ? '↓' : activeSort(sheet)?.direction === 'asc' ? '↑' : '⇅'}
          </button>
        )}
        {displayCaption && (
          <div
            className="chartlane-canvas__caption"
            data-testid="canvas-caption"
          >
            {caption}
          </div>
        )}
      </div>

      {axisMenu && (
        <div
          ref={axisMenuRef}
          className="chartlane-canvas__axis-menu"
          data-testid="axis-context-menu"
          role="menu"
          aria-label="Axis actions"
          style={{
            position: 'fixed',
            left: axisMenu.x,
            top: axisMenu.y,
            zIndex: 1000,
            minWidth: 144,
            padding: 4,
            background: '#ffffff',
            color: 'inherit',
            border: '1px solid #c8c8c8',
            borderRadius: 4,
            boxShadow: '0 4px 16px rgba(0, 0, 0, 0.18)',
          }}
        >
          <button
            type="button"
            role="menuitem"
            data-testid="axis-edit"
            style={{
              display: 'block',
              width: '100%',
              padding: '6px 10px',
              border: 0,
              borderRadius: 2,
              background: 'transparent',
              color: 'inherit',
              font: 'inherit',
              textAlign: 'left',
              cursor: 'pointer',
            }}
            onClick={() => {
              setEditingAxis(axisMenu.key);
              setAxisMenu(null);
            }}
          >
            Edit Axis...
          </button>
          {sheet && (() => {
            const key = axisMenu.key;
            const measure = (key === 'rows' ? sheet.rows : sheet.columns).find((p) => p.agg !== 'NONE');
            const itemStyle = { display: 'block', width: '100%', padding: '6px 10px', border: 0, background: 'transparent', color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer' } as const;
            const entry = (testid: string, label: string, run: () => void) => (
              <button key={testid} type="button" role="menuitem" data-testid={testid} style={itemStyle}
                onClick={() => { setAxisMenu(null); run(); }}>
                {label}
              </button>
            );
            const addLine = () => {
              const item = REFERENCE_ITEMS[0];
              if (item && measure) replaceSheet(addReferenceLine(sheet, item, key, measure));
            };
            return (
              <>
                {entry('axis-add-reference-line', 'Add Reference Line', addLine)}
                {entry('axis-add-annotation', 'Add Annotation…', () => {
                  const body = document.querySelector<HTMLElement>('[data-testid=canvas-body]')?.getBoundingClientRect();
                  setAnnotateMenu({
                    x: axisMenu.x, y: axisMenu.y,
                    px: body ? axisMenu.x - body.left : 0, py: body ? axisMenu.y - body.top : 0,
                    w: body?.width ?? 0, h: body?.height ?? 0, mark: null,
                  });
                })}
                {entry('axis-mark-label', sheet.marks.labelOptions?.show ? 'Hide Mark Label' : 'Mark Label', () => {
                  useStore.getState().patchLabelOptions({ show: !sheet.marks.labelOptions?.show });
                })}
                {entry('axis-format', 'Format…', () => {
                  document.querySelector<HTMLElement>('[data-testid=dp-tab-format]')?.click();
                })}
                {entry('axis-clear-range', 'Clear Axis Range', () => {
                  setAxis(key, { ...(sheet.axes?.[key] ?? {}), range: 'auto', min: null, max: null });
                })}
                {entry('axis-show-header', (sheet.axes?.[key]?.showHeader === false ? 'Show Header' : 'Hide Header'), () => {
                  setAxis(key, { ...(sheet.axes?.[key] ?? {}), showHeader: sheet.axes?.[key]?.showHeader === false });
                })}
              </>
            );
          })()}
        </div>
      )}

      {titleDraft !== null && sheet && (
        <div className="td-overlay" data-testid="edit-title-overlay">
          <div className="td-dialog" role="dialog" aria-modal="true" aria-label="Edit Title">
            <div className="td-head"><h2>Edit Title</h2></div>
            <div className="td-body">
              <select aria-label="Insert" data-testid="title-insert" value="" style={{ marginBottom: 6 }}
                onChange={(event) => event.target.value && setTitleDraft(`${titleDraft}<${event.target.value}>`)}>
                <option value="">Insert ▸</option>
                <option value="Sheet Name">Sheet Name</option>
              </select>
              <textarea autoFocus rows={3} data-testid="title-text" style={{ width: '100%', font: 'inherit' }} value={titleDraft}
                onChange={(event) => setTitleDraft(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Escape') setTitleDraft(null); }} />
            </div>
            <div className="td-foot">
              <button type="button" className="td-btn" onClick={() => setTitleDraft(null)}>Cancel</button>
              <button type="button" className="td-btn td-btn-primary" data-testid="title-ok"
                onClick={() => { replaceSheet({ ...sheet, title: titleDraft }); setTitleDraft(null); }}>OK</button>
            </div>
          </div>
        </div>
      )}

      {viewData && (
        <div className="td-overlay" data-testid="view-data-overlay">
          <div className="td-dialog" role="dialog" aria-modal="true" aria-label="View Data" style={{ maxWidth: 720 }}>
            <div className="td-head"><h2>View Data</h2></div>
            <div role="tablist" style={{ display: 'flex', gap: 4, padding: '0 12px' }}>
              {(['summary', 'full'] as const).map((tab) => (
                <button key={tab} type="button" role="tab" aria-selected={viewTab === tab} data-testid={`view-data-tab-${tab}`}
                  style={{ padding: '4px 10px', border: '1px solid #ccc', background: viewTab === tab ? '#e8f0f8' : '#fff', cursor: 'pointer' }}
                  onClick={() => {
                    setViewTab(tab);
                    if (tab === 'full' && !fullData && viewData.sel) {
                      setFullData({ columns: [], rows: [] });
                      fetchFullData(viewData.sel).then(setFullData, (error: Error) => setFullData({ columns: [], rows: [], error: error.message }));
                    }
                  }}>
                  {tab === 'summary' ? 'Summary' : 'Full Data'}
                </button>
              ))}
            </div>
            <div className="td-body" style={{ maxHeight: 360, overflow: 'auto' }}>
              {viewTab === 'full' && fullData?.error ? <p role="alert">{fullData.error}</p> : (
              <table data-testid={viewTab === 'full' ? 'view-data-full-table' : 'view-data-table'} style={{ borderCollapse: 'collapse', fontSize: 12 }}>
                <thead><tr>{(viewTab === 'full' ? (fullData?.columns ?? []).map((c) => c.name) : viewData.columns).map((c) => <th key={c} style={{ textAlign: 'left', padding: '2px 8px', borderBottom: '1px solid #ccc' }}>{c}</th>)}</tr></thead>
                <tbody>
                  {(viewTab === 'full' ? (fullData?.rows ?? []) : viewData.rows).map((row, i) => (
                    <tr key={i}>{row.map((cell, j) => <td key={j} style={{ padding: '2px 8px' }}>{formatCell(cell)}</td>)}</tr>
                  ))}
                </tbody>
              </table>
              )}
            </div>
            <div className="td-foot"><button type="button" className="td-btn td-btn-primary" data-testid="view-data-close" onClick={() => { setViewData(null); setViewTab('summary'); setFullData(null); }}>Close</button></div>
          </div>
        </div>
      )}

      {annotationDraft && sheet && (
        <div className="td-overlay" data-testid="annotation-dialog-overlay">
          <div className="td-dialog" role="dialog" aria-modal="true" aria-label="Edit Annotation">
            <div className="td-head"><h2>Edit Annotation</h2></div>
            <div className="td-body">
              {annotationDraft.data && (
                <select
                  aria-label="Insert"
                  data-testid="annotation-insert"
                  value=""
                  style={{ marginBottom: 6 }}
                  onChange={(event) => {
                    if (!event.target.value) return;
                    setAnnotationDraft({ ...annotationDraft, text: `${annotationDraft.text}<${event.target.value}>` });
                  }}
                >
                  <option value="">Insert ▸</option>
                  {Object.keys(annotationDraft.data).map((name) => (
                    <option key={name} value={name}>{`<${name}>`}</option>
                  ))}
                </select>
              )}
              <textarea
                autoFocus
                data-testid="annotation-dialog-text"
                rows={5}
                style={{ width: '100%', font: 'inherit' }}
                value={annotationDraft.text}
                onChange={(event) => setAnnotationDraft({ ...annotationDraft, text: event.target.value })}
                onKeyDown={(event) => { if (event.key === 'Escape') setAnnotationDraft(null); }}
              />
            </div>
            <div className="td-foot">
              <button type="button" className="td-btn" data-testid="annotation-dialog-cancel" onClick={() => setAnnotationDraft(null)}>Cancel</button>
              <button
                type="button"
                className="td-btn td-btn-primary"
                data-testid="annotation-dialog-ok"
                onClick={() => {
                  replaceSheet({ ...sheet, annotations: [...(sheet.annotations ?? []), annotationDraft] });
                  setAnnotationDraft(null);
                }}
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {lineMenu && sheet && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 999 }} onMouseDown={() => setLineMenu(null)} />
          <div role="menu" aria-label="Reference line" data-testid="line-menu"
            style={{ position: 'fixed', left: lineMenu.x, top: lineMenu.y, zIndex: 1000, minWidth: 150, padding: 4, background: '#fff', border: '1px solid #c8c8c8', borderRadius: 4, boxShadow: '0 4px 16px rgba(0,0,0,.18)' }}>
            {([['edit', 'Edit…'], ['format', 'Format…'], ['remove', 'Remove']] as const).map(([id, label]) => (
              <button key={id} type="button" role="menuitem" data-testid={`line-menu-${id}`}
                style={{ display: 'block', width: '100%', padding: '6px 10px', border: 0, background: 'transparent', textAlign: 'left', cursor: 'pointer', font: 'inherit' }}
                onClick={() => {
                  const target = lineMenu.id;
                  setLineMenu(null);
                  if (id === 'remove') replaceSheet({ ...sheet, referenceLines: (sheet.referenceLines ?? []).filter((line) => line.id !== target) });
                  else setEditingLineId(target);
                }}>
                {label}
              </button>
            ))}
          </div>
        </>
      )}

      {headerMenu && sheet && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 999 }} onMouseDown={() => setHeaderMenu(null)} />
          <div role="menu" aria-label="Header" data-testid="header-menu"
            style={{ position: 'fixed', left: headerMenu.x, top: headerMenu.y, zIndex: 1000, minWidth: 170, padding: 4, background: '#fff', border: '1px solid #c8c8c8', borderRadius: 4, boxShadow: '0 4px 16px rgba(0,0,0,.18)' }}>
            {(() => {
              const m = headerMenu;
              const pill = [...sheet.rows, ...sheet.columns].find((p) => p.field === m.field && p.agg === 'NONE');
              const label = pill ? pillLabel(pill) : m.field;
              const hidden = (sheet.hideHeaders ?? []).includes(label);
              const measure = [...sheet.rows, ...sheet.columns].find((p) => p.agg !== 'NONE' && !p.discrete) ?? null;
              const item = (id: string, text: string, run: () => void) => (
                <button key={id} type="button" role="menuitem" data-testid={`header-${id}`}
                  style={{ display: 'block', width: '100%', padding: '6px 10px', border: 0, background: 'transparent', textAlign: 'left', cursor: 'pointer', font: 'inherit' }}
                  onClick={() => { setHeaderMenu(null); run(); }}>
                  {text}
                </button>
              );
              const sortBy = (direction: 'asc' | 'desc') =>
                useStore.getState().setSort({ field: m.field, by: measure ? 'field' : 'alpha', pill: measure, direction, order: [] });
              return (
                <>
                  {item('sort-asc', 'Sort Ascending', () => sortBy('asc'))}
                  {item('sort-desc', 'Sort Descending', () => sortBy('desc'))}
                  {item('show-header', hidden ? 'Show Header' : 'Hide Header', () =>
                    replaceSheet({ ...sheet, hideHeaders: hidden ? (sheet.hideHeaders ?? []).filter((n) => n !== label) : [...(sheet.hideHeaders ?? []), label] }))}
                  {item('rotate', (sheet.rotateLabels ?? []).includes(label) ? 'Rotate Label Back' : 'Rotate Label', () =>
                    replaceSheet({ ...sheet, rotateLabels: (sheet.rotateLabels ?? []).includes(label) ? (sheet.rotateLabels ?? []).filter((n) => n !== label) : [...(sheet.rotateLabels ?? []), label] }))}
                  {item('group', 'Group…', () => window.dispatchEvent(new CustomEvent('chartlane:open-field-dialog', { detail: { kind: 'group', field: m.field } })))}
                  {item('edit-alias', 'Edit Alias…', () => setAliasDraft({ field: m.field, member: m.member, value: m.member }))}
                  {item('format', 'Format…', () => document.querySelector<HTMLElement>('[data-testid=dp-tab-format]')?.click())}
                </>
              );
            })()}
          </div>
        </>
      )}

      {aliasDraft && sheet && (
        <div className="td-overlay" data-testid="alias-overlay">
          <div className="td-dialog" role="dialog" aria-modal="true" aria-label="Edit Alias">
            <div className="td-head"><h2>Edit Alias [{aliasDraft.member}]</h2></div>
            <div className="td-body">
              <input autoFocus data-testid="alias-input" className="td-input" value={aliasDraft.value}
                onChange={(e) => setAliasDraft({ ...aliasDraft, value: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Escape') setAliasDraft(null); }} />
            </div>
            <div className="td-foot">
              <button type="button" className="td-btn" onClick={() => setAliasDraft(null)}>Cancel</button>
              <button type="button" className="td-btn td-btn-primary" data-testid="alias-ok"
                onClick={() => {
                  const d = aliasDraft;
                  setAliasDraft(null);
                  useStore.getState().setAlias(sheet.datasource, d.field, d.member, d.value === d.member ? null : d.value);
                }}>OK</button>
            </div>
          </div>
        </div>
      )}

      {annotateMenu && sheet && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 999 }} onMouseDown={() => setAnnotateMenu(null)} />
          <div role="menu" aria-label="Annotate" data-testid="annotate-menu"
            style={{ position: 'fixed', left: annotateMenu.x, top: annotateMenu.y, zIndex: 1000, minWidth: 150, padding: 4, background: '#fff', border: '1px solid #c8c8c8', borderRadius: 4, boxShadow: '0 4px 16px rgba(0,0,0,.18)' }}>
            {annotateMenu.mark && (
              <>
                {([
                  ['keep', 'Keep Only'],
                  ['exclude', 'Exclude'],
                  ['data', 'View Data…'],
                ] as const).map(([id, label]) => (
                  <button key={id} type="button" role="menuitem" data-testid={`mark-menu-${id}`}
                    style={{ display: 'block', width: '100%', padding: '6px 10px', border: 0, background: 'transparent', textAlign: 'left', cursor: 'pointer', font: 'inherit' }}
                    onClick={() => {
                      const m = annotateMenu.mark!;
                      setAnnotateMenu(null);
                      if (id === 'data') {
                        if (!displayResult) return;
                        const rows = rowsOfSelection(displayResult, m);
                        setViewTab('summary');
                        setFullData(null);
                        setViewData({ columns: displayResult.columns.map((c) => c.name), rows, sel: m });
                        return;
                      }
                      const exact = tupleFilter(m, id === 'exclude');
                      if (exact) {
                        useStore.getState().addFilter(exact.field, exact);
                        return;
                      }
                      const targets = id === 'exclude' ? [{ field: m.field, values: m.values }] : keepOnlyTargets(m);
                      for (const target of targets) {
                        const pill: Pill = { field: target.field, agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null };
                        useStore.getState().addFilter(pill, { field: pill, kind: 'categorical', context: false, values: target.values, exclude: id === 'exclude', show: false });
                      }
                    }}>
                    {label}
                  </button>
                ))}
                <div role="separator" style={{ borderTop: '1px solid #e4e4e4', margin: '4px 0' }} />
              </>
            )}
            {!annotateMenu.mark && ([
              ['plot-format', 'Format…', () => document.querySelector<HTMLElement>('[data-testid=dp-tab-format]')?.click()],
              ['plot-trend-lines', 'Trend Lines…', () => document.querySelector<HTMLElement>('[data-testid=dp-tab-analytics]')?.click()],
              ['plot-highlight', 'Highlight…', () => useUi.getState().toggleHighlighter()],
              ['plot-view-data', 'View Data…', () => {
                if (!displayResult) return;
                setViewTab('summary');
                setFullData(null);
                setViewData({ columns: displayResult.columns.map((c) => c.name), rows: displayResult.rows });
              }],
            ] as const).map(([id, label, run]) => (
              <button key={id} type="button" role="menuitem" data-testid={id}
                style={{ display: 'block', width: '100%', padding: '6px 10px', border: 0, background: 'transparent', textAlign: 'left', cursor: 'pointer', font: 'inherit' }}
                onClick={() => { setAnnotateMenu(null); run(); }}>
                {label}
              </button>
            ))}
            {!annotateMenu.mark && <div role="separator" style={{ borderTop: '1px solid #e4e4e4', margin: '4px 0' }} />}
            <div style={{ padding: '4px 10px', color: '#666', fontSize: 11 }}>Annotate</div>
            {(['mark', 'point', 'area'] as const).map((type) => (
              <button key={type} type="button" role="menuitem" data-testid={`annotate-${type}`}
                style={{ display: 'block', width: '100%', padding: '6px 10px', border: 0, background: 'transparent', textAlign: 'left', cursor: 'pointer', font: 'inherit' }}
                onClick={() => {
                  const m = annotateMenu;
                  setAnnotateMenu(null);
                  const full = type === 'mark' && m.mark && displayResult ? markAnnotation(displayResult, m.mark.values) : null;
                  const markText = full?.text ?? (m.mark ? `${m.mark.field}: ${m.mark.values.join(', ')}` : 'Mark');
                  // Keep the whole box inside the view: flip to the left of the mark when there is no room on the right.
                  const BOX_W = 200;
                  const BOX_H = full ? 24 + 16 * full.text.split('\n').length : 40;
                  // The anchor is the mark's right end when it can be found, else the clicked point.
                  const bodyLeft = m.x - m.px;
                  const bodyTop = m.y - m.py;
                  const markRect = type === 'mark' && m.mark ? layout?.findMark(m.mark.values) ?? null : null;
                  const ax = markRect ? markRect.right - bodyLeft : m.px;
                  const ay = markRect ? markRect.top + markRect.height / 2 - bodyTop : m.py;
                  let bx = ax + 30;
                  if (bx + BOX_W > m.w) bx = ax - 30 - BOX_W;
                  bx = Math.min(Math.max(0, bx), Math.max(0, m.w - BOX_W));
                  let by = ay - 50;
                  by = Math.min(Math.max(0, by), Math.max(0, m.h - BOX_H));
                  const chartBox = layout?.box() ?? null;
                  const annotation: Annotation = {
                    id: `an-${Date.now()}`,
                    type,
                    text: type === 'mark' ? markText : type === 'point' ? 'Point' : 'Area',
                    x: ax,
                    y: ay,
                    bx,
                    by,
                    dx: bx - ax,
                    dy: by - ay,
                    ...(type !== 'mark' && chartBox ? { fx: (m.x - chartBox.left) / chartBox.width, fy: (m.y - chartBox.top) / chartBox.height } : {}),
                    ...(type === 'area' ? { fw: 40 / (chartBox?.width ?? 800), fh: 30 / (chartBox?.height ?? 500) } : {}),
                    ...(type === 'mark' && m.mark ? { field: m.mark.field, values: m.mark.values } : {}),
                    ...(full ? { data: full.data } : {}),
                  };
                  // Tableau opens Edit Annotation: type your own text, OK adds it.
                  setAnnotationDraft(annotation);
                }}>
                {type === 'mark' ? 'Mark…' : type === 'point' ? 'Point…' : 'Area…'}
              </button>
            ))}
          </div>
        </>
      )}

      {sheet && editingLineId && (
        <ReferenceLineDialog
          key={editingLineId}
          measures={[...sheet.columns, ...sheet.rows].filter((p) => p.agg !== 'NONE').map((pill) => ({ pill, label: pillLabel(pill) }))}
          initial={(sheet.referenceLines ?? []).find((line) => line.id === editingLineId)}
          onClose={() => setEditingLineId(null)}
          onSave={(line) => {
            upsertReferenceLine(line);
            setEditingLineId(null);
          }}
          onDelete={() => {
            replaceSheet({ ...sheet, referenceLines: (sheet.referenceLines ?? []).filter((line) => line.id !== editingLineId) });
            setEditingLineId(null);
          }}
        />
      )}

      {sheet && editingAxis && (
        <AxisDialog
          axisKey={editingAxis}
          axisTitle={(() => {
            const list = editingAxis === 'rows' ? sheet.rows : sheet.columns;
            const m = list.find((p) => p.agg !== 'NONE');
            return m ? pillLabel(m) : editingAxis;
          })()}
          value={sheet.axes?.[editingAxis] ?? {}}
          onApply={(value) => {
            if (editingAxis) setAxis(editingAxis, value);
            setEditingAxis(null);
            setAxisMenu(null);
          }}
          onClose={() => setEditingAxis(null)}
        />
      )}

      {sheet && showStatusBar && (
        <StatusBar sheet={sheet} result={displayResult} />
      )}
    </section>
  );
}

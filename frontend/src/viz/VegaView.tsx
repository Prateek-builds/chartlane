// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import embed from 'vega-embed';
import { hasRichTags, richTooltipHtml } from './richTooltip';
import type { QueryResult, SheetSpec } from '../types';
import { buildVegaSpec } from './vegaSpec';
import { attachInteractions, headerField } from './markInteract';
import type { SceneView } from './markInteract';
import { tupleFromDatum, unionTuples } from './tuples';
import { useStore } from '../store';
import { MEASURE_NAMES } from '../types';
import type { MarkTuple } from './tuples';

/**
 * Tableau hides mark labels that collide with a neighbour unless "Allow labels
 * to overlap" is on. Greedy, in drawing order: a label that overlaps one
 * already kept is hidden.
 */
export function hideCollidingLabels(host: ParentNode): number {
  const labels = Array.from(host.querySelectorAll<SVGTextElement>('.mark-text.role-mark text'));
  const kept: DOMRect[] = [];
  let hidden = 0;
  for (const label of labels) {
    label.style.display = '';
    const rect = label.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const clash = kept.some(
      (other) => rect.left < other.right && rect.right > other.left && rect.top < other.bottom && rect.bottom > other.top,
    );
    if (clash) {
      label.style.display = 'none';
      hidden += 1;
    } else {
      kept.push(rect);
    }
  }
  return hidden;
}

export interface MarkEvent {
  field: string;
  values: string[];
  /** Every dimension of the mark(s) (two or more dimensions on the view). */
  tuples?: MarkTuple[];
  x: number;
  y: number;
}

export interface VegaViewProps {
  sheet: SheetSpec;
  result: QueryResult;
  width?: number;
  height?: number;
  onSelect?: (sel: { field: string; values: string[]; tuples?: MarkTuple[] } | null) => void;
  onHover?: (ev: MarkEvent | null) => void;
  onMenu?: (ev: MarkEvent) => void;
  /** A header dragged onto another one: the dimension's members in their new order. */
  onReorder?: (field: string, order: string[], parent?: { field: string; value: string }, siblings?: { value: string; order: string[] }[]) => void;
  highlight?: string[];
  /** Highlight marks matching these tuples (all their dimensions) instead of single values. */
  highlightTuples?: MarkTuple[];
  showLegend?: boolean;
  /** Called after every render with a way to locate marks on screen (annotations anchor to data). */
  onLayout?: (layout: ViewLayout | null) => void;
}

export interface ViewLayout {
  /** The drawn chart's box, in client pixels. */
  box(): DOMRect | null;
  /** Client-pixel rectangle of the first mark whose data holds all these values, or null when no such mark is drawn. */
  findMark(values: string[]): DOMRect | null;
  /** Dimension values of the marks that intersect a client-pixel rectangle (rubber-band selection). */
  marksInRect(rect: { left: number; top: number; right: number; bottom: number }): { field: string; values: string[] } | null;
}

type Selection = { field: string; values: string[]; tuples?: MarkTuple[] } | null;
type Size = { width?: number; height?: number };

interface ViewHandle {
  finalize: () => void;
  addEventListener?: (
    type: string,
    handler: (event: unknown, item: unknown) => void,
  ) => void;
  signal?: (name: string) => unknown;
  scenegraph?: () => { root: unknown };
}

const HOST_STYLE: CSSProperties = {
  width: '100%',
  height: '100%',
  minWidth: 0,
  minHeight: 0,
  boxSizing: 'border-box',
  overflow: 'hidden',
  fontFamily: 'system-ui',
  fontSize: 13,
  color: '#1b2430',
  backgroundColor: '#f4f6f9',
  border: '1px solid #d9dfe7',
};

function clear(host: HTMLDivElement): void {
  while (host.firstChild) host.removeChild(host.firstChild);
}

function columnFor(key: string, result: QueryResult) {
  return result.columns.find(
    (column) =>
      column.key === key || column.name === key || column.field === key,
  );
}

function toSelection(
  key: string,
  raw: unknown,
  result: QueryResult,
): Selection {
  const values = (Array.isArray(raw) ? raw : [raw])
    .filter((value) => value !== null && value !== undefined)
    .map((value) => String(value));
  if (!values.length) return null;
  return {
    field: columnFor(key, result)?.field ?? key,
    values,
  };
}

function selectionFrom(
  value: Record<string, unknown>,
  result: QueryResult,
): Selection {
  if (typeof value.field === 'string' && Array.isArray(value.values)) {
    return toSelection(value.field, value.values, result);
  }
  const point = value.vlPoint as
    | { or?: unknown[]; and?: unknown[] }
    | undefined;
  if (point && typeof point === 'object') {
    const tuples = (point.or ?? point.and ?? []).filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === 'object' && !Array.isArray(item),
    );
    const firstKey = Object.keys(tuples[0] ?? {}).find(
      (key) => !key.startsWith('_'),
    );
    if (firstKey === undefined) return null;
    return toSelection(
      firstKey,
      tuples
        .map((tuple) => tuple[firstKey])
        .filter((item) => item !== undefined),
      result,
    );
  }
  const entries = Object.entries(value).filter(
    ([key]) => !key.startsWith('_') && !key.endsWith('__end'),
  );
  const chosen =
    entries.find(
      ([key]) => columnFor(key, result)?.role === 'dimension',
    ) ?? entries[0];
  return chosen ? toSelection(chosen[0], chosen[1], result) : null;
}

/** A mark's selection: its first dimension plus the tuple of all its dimensions. */
function markSelection(
  datum: Record<string, unknown>,
  result: QueryResult,
): Selection {
  const base = selectionFrom(datum, result);
  if (!base) return base;
  const state = useStore.getState();
  const datasource = state.workbook.sheets[state.activeTab]?.datasource;
  const skip = new Set<string>([MEASURE_NAMES]);
  for (const set of state.workbook.datasources.find((item) => item.id === datasource)?.sets ?? []) skip.add(set.name);
  const tuple = tupleFromDatum(datum, result, skip);
  return tuple ? { ...base, tuples: [tuple] } : base;
}

function datumFromItem(item: unknown): Record<string, unknown> | null {
  const datum =
    item && typeof item === 'object'
      ? (item as { datum?: unknown }).datum
      : null;
  if (!datum || typeof datum !== 'object' || Array.isArray(datum)) {
    return null;
  }
  return datum as Record<string, unknown>;
}

function pointerPosition(event: unknown): { x: number; y: number } {
  const pointer = event as {
    clientX?: unknown;
    clientY?: unknown;
  } | null;
  return {
    x: typeof pointer?.clientX === 'number' ? pointer.clientX : 0,
    y: typeof pointer?.clientY === 'number' ? pointer.clientY : 0,
  };
}

function hasPointSelection(spec: object): boolean {
  const pending: any[] = [spec];
  while (pending.length) {
    const node = pending.pop();
    if (!node || typeof node !== 'object') continue;
    if (
      Array.isArray(node.params) &&
      node.params.some(
        (param: any) =>
          param?.name === 'sel' && param?.select?.type === 'point',
      )
    ) {
      return true;
    }
    if (node.spec) pending.push(node.spec);
    if (Array.isArray(node.layer)) pending.push(...node.layer);
  }
  return false;
}

function sameField(a: Selection, b: Selection): boolean {
  return Boolean(a && b && a.field === b.field);
}

function mergeSelections(a: NonNullable<Selection>, b: NonNullable<Selection>): NonNullable<Selection> {
  const tuples = a.tuples || b.tuples ? unionTuples(a.tuples ?? [], b.tuples ?? []) : undefined;
  return {
    field: b.field,
    values: union(a.values, b.values),
    ...(tuples ? { tuples } : {}),
  };
}

function union(a: string[], b: string[]): string[] {
  return [...new Set([...a, ...b])];
}

export function VegaView({
  sheet,
  result,
  width,
  height,
  onSelect,
  onHover,
  onReorder,
  onLayout,
  onMenu,
  showLegend = true,
  highlight,
  highlightTuples,
}: VegaViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  // A clicked legend entry lights its marks (local to this view).
  const [legendPick, setLegendPick] = useState<string[] | null>(null);
  const legendPickRef = useRef(legendPick);
  legendPickRef.current = legendPick;
  const shownHighlight = legendPick ?? highlight;
  const shownTuples = legendPick ? undefined : highlightTuples;
  const highlightKey =
    (shownHighlight ? shownHighlight.join('\u001f') : '') +
    (shownTuples ? JSON.stringify(shownTuples) : '');
  const currentSel = useRef<Selection>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onLayoutRef = useRef(onLayout);
  onLayoutRef.current = onLayout;
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;
  const onHoverRef = useRef(onHover);
  onHoverRef.current = onHover;
  const onMenuRef = useRef(onMenu);
  onMenuRef.current = onMenu;

  const [autoSize, setAutoSize] = useState<Size | null>(null);
  const needsMeasurement = width === undefined || height === undefined;

  useEffect(() => {
    if (!needsMeasurement) return;
    const parent = hostRef.current?.parentElement;
    const update = () => {
      const rect = parent?.getBoundingClientRect();
      const measuredWidth = rect?.width || parent?.clientWidth || 0;
      const measuredHeight = rect?.height || parent?.clientHeight || 0;
      const next: Size = {
        width:
          Number.isFinite(measuredWidth) && measuredWidth > 0
            ? Math.floor(measuredWidth)
            : undefined,
        height:
          Number.isFinite(measuredHeight) && measuredHeight > 0
            ? Math.floor(measuredHeight)
            : undefined,
      };
      setAutoSize((previous) =>
        previous &&
        previous.width === next.width &&
        previous.height === next.height
          ? previous
          : next,
      );
    };

    update();
    if (!parent || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [needsMeasurement]);

  const chartWidth = width ?? autoSize?.width;
  const chartHeight = height ?? autoSize?.height;
  const ready = !needsMeasurement || autoSize !== null;
  const selectionEnabled = Boolean(onSelect);

  useEffect(() => {
    setLegendPick(null);
    currentSel.current = null;
  }, [sheet, result]);

  useEffect(() => {
    if (!ready) return;
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
    let view: ViewHandle | null = null;
    let lastDatum: Record<string, unknown> | null = null;
    let removeInteractions: (() => void) | null = null;
    const spec = buildVegaSpec(sheet, result, {
      width: chartWidth,
      height: chartHeight,
      selection: selectionEnabled,
      legend: showLegend,
      highlight: shownHighlight,
      highlightTuples: shownTuples,
    });
    clear(host);

    const handleContextMenu = (event: MouseEvent): void => {
      const handler = onMenuRef.current;
      if (!handler || !lastDatum) return;
      const selection = markSelection(lastDatum, result);
      if (!selection) return;
      event.preventDefault();
      handler({
        ...selection,
        x: event.clientX,
        y: event.clientY,
      });
    };

    if (onMenuRef.current) {
      host.addEventListener('contextmenu', handleContextMenu);
    }

    const run = async () => {
      try {
        const embedded = await embed(host, spec, {
          actions: false,
          renderer: 'svg',
          tooltip: {
            // A tooltip written in Edit Tooltip carries <b>, <i> and <font> tags: draw them, escape everything else.
            formatTooltip: (value: unknown, valueToHtml: (v: unknown) => string) => {
              const entries = value && typeof value === 'object' ? Object.values(value as Record<string, unknown>) : [];
              if (entries.length === 1 && typeof entries[0] === 'string' && hasRichTags(entries[0])) return richTooltipHtml(entries[0]);
              return valueToHtml(value);
            },
          },
        });
        const nextView = embedded.view as unknown as ViewHandle;
        if (disposed) {
          nextView.finalize();
          return;
        }
        view = nextView;
        if (sheet.marks.labelOptions?.allowOverlap !== true) hideCollidingLabels(host);
        const dimensionKeys = result.columns.filter((c) => c.role === 'dimension').map((c) => c.key);
        onLayoutRef.current?.({
          box: () => host.querySelector('svg')?.getBoundingClientRect() ?? null,
          marksInRect: (rect) => {
            try {
              const root = nextView.scenegraph?.().root as { items?: unknown[] } | undefined;
              const hits = new Map<string, Set<string>>();
              const walk = (node: unknown): void => {
                if (!node || typeof node !== 'object') return;
                const n = node as { items?: unknown[]; datum?: Record<string, unknown>; _svg?: Element };
                const tag = n._svg?.tagName?.toLowerCase();
                if (n._svg && tag !== 'g' && tag !== 'text' && n.datum && typeof n.datum === 'object') {
                  const r = n._svg.getBoundingClientRect();
                  if (r.right >= rect.left && r.left <= rect.right && r.bottom >= rect.top && r.top <= rect.bottom) {
                    for (const key of dimensionKeys) {
                      const v = n.datum[key];
                      if (v == null) continue;
                      const set = hits.get(key) ?? new Set<string>();
                      set.add(String(v));
                      hits.set(key, set);
                    }
                  }
                }
                if (Array.isArray(n.items)) n.items.forEach(walk);
              };
              walk(root);
              // The innermost dimension names the marks; its values select them.
              const keys = dimensionKeys.filter((k) => hits.has(k));
              const key = keys[keys.length - 1];
              if (!key) return null;
              const column = result.columns.find((c) => c.key === key);
              return { field: column?.field ?? key, values: [...hits.get(key)!] };
            } catch {
              return null;
            }
          },
          findMark: (values) => {
           try {
            const root = nextView.scenegraph?.().root as { items?: unknown[] } | undefined;
            let found: DOMRect | null = null;
            const walk = (node: unknown): void => {
              if (found || !node || typeof node !== 'object') return;
              const n = node as { items?: unknown[]; datum?: Record<string, unknown>; _svg?: Element; marktype?: string };
              const tag = n._svg?.tagName?.toLowerCase();
              if (n._svg && tag !== 'g' && tag !== 'text' && n.datum && typeof n.datum === 'object') {
                const d = n.datum;
                const cells = dimensionKeys.map((k) => String(d[k]));
                if (values.every((v) => cells.includes(v))) {
                  found = n._svg.getBoundingClientRect();
                  return;
                }
              }
              if (Array.isArray(n.items)) n.items.forEach(walk);
            };
            walk(root);
            return found;
           } catch {
            return null; // the view was finalized by a newer render
           }
          },
        });

        const emit = (selection: Selection, additive: boolean): void => {
          let next = selection;
          const previous = currentSel.current;
          if (additive && next && previous && (sameField(previous, next) || next.tuples || previous.tuples)) {
            next = mergeSelections(previous, next);
          }
          currentSel.current = next;
          onSelectRef.current?.(next);
        };

        removeInteractions = attachInteractions(
          host,
          nextView as unknown as SceneView,
          {
            onBand: (marks, additive) => {
              setLegendPick(null);
              const picked = new Map<string, string[]>();
              let tuples: MarkTuple[] = [];
              for (const mark of marks) {
                const found = mark.datum
                  ? markSelection(mark.datum, result)
                  : null;
                if (!found) continue;
                picked.set(
                  found.field,
                  union(picked.get(found.field) ?? [], found.values),
                );
                if (found.tuples) tuples = unionTuples(tuples, found.tuples);
              }
              const first = [...picked.entries()][0];
              if (!first) {
                if (!additive) emit(null, false);
                return;
              }
              emit(
                { field: first[0], values: first[1], ...(tuples.length ? { tuples } : {}) },
                additive,
              );
            },
            onHeader: (label, additive, context) => {
              setLegendPick(null);
              const field = headerField(label, result);
              if (!field) return;
              // A label inside a facet pane only selects that pane's marks: add the pane's own dimensions.
              const tuple: MarkTuple = { [field]: label };
              for (const column of result.columns) {
                const raw = context[column.key];
                if (column.role === 'dimension' && raw !== undefined && raw !== null && tuple[column.field] === undefined) {
                  tuple[column.field] = String(raw);
                }
              }
              emit(
                { field, values: [label], ...(Object.keys(tuple).length > 1 ? { tuples: [tuple] } : {}) },
                additive,
              );
            },
            onReorder: (label, target, ordered, context, panes) => {
              const field = headerField(label, result);
              if (!field || !onReorderRef.current) return;
              const next = ordered.filter((item) => item !== label);
              next.splice(Math.max(0, next.indexOf(target)) + (ordered.indexOf(label) < ordered.indexOf(target) ? 1 : 0), 0, label);
              // An inner dimension is ordered per parent member: the nearest outer dimension on the same shelf.
              const own = result.columns.find((column) => column.field === field && column.role === 'dimension');
              const outer = own
                ? result.columns.filter((column) => column.role === 'dimension' && column.shelf === own.shelf && result.columns.indexOf(column) < result.columns.indexOf(own) && context[column.key] !== undefined && context[column.key] !== null)
                : [];
              const parent = outer[outer.length - 1];
              // The other parents keep the order they show now (the engine would otherwise use the data order for them).
              const siblings = parent
                ? panes
                    .filter((pane) => pane.context[parent.key] !== undefined && pane.context[parent.key] !== null && JSON.stringify(pane.context) !== JSON.stringify(context))
                    .map((pane) => ({ value: String(pane.context[parent.key]), order: pane.labels }))
                : [];
              onReorderRef.current(field, next, parent ? { field: parent.field, value: String(context[parent.key]) } : undefined, siblings);
            },
            onLegend: (label, additive) => {
              const now = legendPickRef.current ?? [];
              const next = additive
                ? now.includes(label)
                  ? now.filter((value) => value !== label)
                  : [...now, label]
                : now.length === 1 && now[0] === label
                  ? []
                  : [label];
              setLegendPick(next.length ? next : null);
            },
          },
        );

        if (onSelectRef.current && hasPointSelection(spec)) {
          nextView.addEventListener?.('click', (_event, item) => {
            setLegendPick(null);
            const datum =
              item && typeof item === 'object'
                ? (item as { datum?: unknown }).datum
                : null;
            if (
              !datum ||
              typeof datum !== 'object' ||
              Array.isArray(datum)
            ) {
              currentSel.current = null;
              onSelectRef.current?.(null);
              return;
            }

            let selected: Selection = null;
            try {
              const signal = nextView.signal?.('sel');
              if (
                signal &&
                typeof signal === 'object' &&
                !Array.isArray(signal)
              ) {
                selected = selectionFrom(
                  signal as Record<string, unknown>,
                  result,
                );
              }
            } catch {
              // A selection signal may not be initialized yet.
            }
            const modifier = _event as MouseEvent | null;
            const clicked = markSelection(datum as Record<string, unknown>, result);
            emit(
              selected
                ? { ...selected, ...(clicked?.tuples ? { tuples: clicked.tuples } : {}) }
                : clicked,
              Boolean(modifier?.ctrlKey || modifier?.metaKey),
            );
          });
        }

        if (onHoverRef.current || onMenuRef.current) {
          nextView.addEventListener?.('mouseover', (event, item) => {
            const datum = datumFromItem(item);
            lastDatum = datum;
            if (!datum) return;

            const selection = markSelection(datum, result);
            if (!selection) return;

            const handler = onHoverRef.current;
            if (!handler) return;
            const point = pointerPosition(event);
            handler({
              ...selection,
              x: point.x,
              y: point.y,
            });
          });

          nextView.addEventListener?.('mouseout', () => {
            lastDatum = null;
            onHoverRef.current?.(null);
          });
        }
      } catch {
        if (!disposed) host.textContent = 'Unable to render chart';
      }
    };

    void run();
    return () => {
      disposed = true;
      host.removeEventListener('contextmenu', handleContextMenu);
      removeInteractions?.();
      const current = view;
      view = null;
      current?.finalize();
    };
  }, [
    sheet,
    result,
    chartWidth,
    chartHeight,
    ready,
    selectionEnabled,
    showLegend,
    highlightKey,
  ]);

  return (
    <div ref={hostRef} data-testid="vega-view" style={HOST_STYLE} />
  );
}

export default VegaView;
